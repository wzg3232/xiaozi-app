package com.ichat.studio;

import android.app.Activity;
import android.os.Bundle;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.graphics.Color;
import android.content.Intent;
import android.net.Uri;
import android.util.Log;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.ValueCallback;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.ConsoleMessage;
import android.webkit.WebResourceError;
import android.webkit.PermissionRequest;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.util.HashMap;
import java.util.Locale;
import org.json.JSONObject;

/** Bundled UI with explicit, user-controlled access to native capabilities. */
public final class MainActivity extends Activity {
    private static volatile boolean foreground;
    static boolean isInForeground(){return foreground;}
    private WebView web;
    private NativeActions actions;
    private Object systemBackCallback;
    private String pendingImportantItemId=null;
    private int importantDispatchAttempts=0;
    private String pendingAnnouncementId=null;
    private int announcementDispatchAttempts=0;
    private final Handler pushHandler = new Handler(Looper.getMainLooper());
    private final Runnable pushSync = new Runnable() {
        @Override public void run() { syncPushSession(); pushHandler.postDelayed(this, 4000); }
    };
    @Override public void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        PromptChannels.ensure(this);
        captureImportantItem(getIntent());
        captureAnnouncement(getIntent());
        getWindow().setStatusBarColor(Color.rgb(250,247,253));
        getWindow().setNavigationBarColor(Color.rgb(250,247,253));
        int flags=View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        if(Build.VERSION.SDK_INT>=26) flags|=View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        getWindow().getDecorView().setSystemUiVisibility(flags);
        final FrameLayout container=new FrameLayout(this);
        container.setBackgroundColor(Color.rgb(250,247,253));
        web=new WebView(this);
        web.setBackgroundColor(Color.rgb(250,247,253));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setUseWideViewPort(true);
        web.getSettings().setLoadWithOverviewMode(false);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setMediaPlaybackRequiresUserGesture(true);
        actions=new NativeActions(this,web);
        web.addJavascriptInterface(actions,"iChatNative");
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage message) {
                Log.i("iChatWeb",message.message()+" at "+message.sourceId()+":"+message.lineNumber());
                return true;
            }
            @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> callback,FileChooserParams params) {
                return actions!=null&&actions.showFileChooser(view,callback,params);
            }
            @Override public void onPermissionRequest(PermissionRequest request) {
                if(actions==null) request.deny(); else actions.onWebPermissionRequest(request);
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if(actions!=null) actions.onWebPermissionCancelled(request);
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageStarted(WebView view,String url,android.graphics.Bitmap icon) {
                if(actions!=null) actions.pageChanged();
            }
            @Override public void onPageFinished(WebView view,String url) {
                syncPushSession();
                if(!foreground&&web!=null)web.evaluateJavascript("window.iChatAppBackground&&window.iChatAppBackground()",null);
                if(pendingImportantItemId!=null){
                    if(isAppMainPage(url)){importantDispatchAttempts=0;dispatchPendingImportantItem();}
                    else if(web!=null)web.loadUrl("http://localhost/index.html?native=1");
                }
                if(pendingAnnouncementId!=null){
                    if(isAppMainPage(url)){announcementDispatchAttempts=0;dispatchPendingAnnouncement();}
                    else if(web!=null)web.loadUrl("http://localhost/index.html?native=1");
                }
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest request) {
                Uri uri=request.getUrl();
                if(!NativeActions.isLocalOrigin(uri)) return null;
                String file=uri.getPath();
                if(file==null||"/".equals(file)) file="/index.html";
                if(file.contains("..")||file.contains("\\")||file.indexOf('\0')>=0) return missing();
                try {
                    String lower=file.toLowerCase(Locale.ROOT);
                    String mime=lower.endsWith(".html")?"text/html":lower.endsWith(".js")?"text/javascript":lower.endsWith(".css")?"text/css":lower.endsWith(".svg")?"image/svg+xml":lower.endsWith(".png")?"image/png":lower.endsWith(".jpg")||lower.endsWith(".jpeg")?"image/jpeg":lower.endsWith(".ttf")?"font/ttf":lower.endsWith(".json")?"application/json":"application/octet-stream";
                    HashMap<String,String> headers=new HashMap<>();headers.put("Cache-Control","no-cache");
                    // JavascriptInterface is exposed to frames too: disallow frames and external scripts.
                    headers.put("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: data:; connect-src 'self' https: wss: http: ws:; worker-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'none'");
                    return new WebResourceResponse(mime,"UTF-8",200,"OK",headers,getAssets().open(file.substring(1)));
                } catch(Exception error) {Log.e("iChatAssets","Cannot open "+file,error);return missing();}
            }
            @Override public void onReceivedError(WebView view,WebResourceRequest request,WebResourceError error) {
                Log.e("iChatWeb","Load failed: "+request.getUrl()+" "+error.getDescription());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request) {
                return !NativeActions.isLocalOrigin(request.getUrl());
            }
        });
        container.addView(web,new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT,FrameLayout.LayoutParams.MATCH_PARENT));
        container.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override public WindowInsets onApplyWindowInsets(View view,WindowInsets insets) {
                view.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
                return insets.consumeSystemWindowInsets();
            }
        });
        setContentView(container);
        if(Build.VERSION.SDK_INT>=33)systemBackCallback=BackApi33.install(this);
        if(savedState==null||web.restoreState(savedState)==null||!NativeActions.isLocalPage(web.getUrl())) web.loadUrl("http://localhost/index.html?native=1");
    }
    private void syncPushSession() {
        if (web == null) return;
        web.evaluateJavascript("(function(){try{var s=JSON.parse(localStorage.getItem('ichat.session')||'null');return JSON.stringify({b:(window.ICHAT_CONFIG&&window.ICHAT_CONFIG.serverUrl)||localStorage.getItem('ichat.server')||'',t:(s&&s.token)||''});}catch(e){return '';}})()", new ValueCallback<String>() {
            @Override public void onReceiveValue(String value) {
                if (value == null || value.isEmpty() || "null".equals(value)) return;
                try {
                    String raw = value;
                    if (raw.startsWith("\"")) raw = new org.json.JSONTokener(raw).nextValue().toString();
                    org.json.JSONObject session = new org.json.JSONObject(raw);
                    PushRegistrar.updateSession(MainActivity.this, session.optString("b",""), session.optString("t",""));
                } catch (Exception ignored) {}
            }
        });
    }
    private WebResourceResponse missing() {
        return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",java.util.Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
    }
    @Override protected void onNewIntent(Intent intent){
        super.onNewIntent(intent);
        setIntent(intent);
        captureImportantItem(intent);
        captureAnnouncement(intent);
        if(web!=null&&pendingImportantItemId!=null){
            if(isAppMainPage(web.getUrl())){importantDispatchAttempts=0;dispatchPendingImportantItem();}
            else web.loadUrl("http://localhost/index.html?native=1");
        }
        if(web!=null&&pendingAnnouncementId!=null){
            if(isAppMainPage(web.getUrl())){announcementDispatchAttempts=0;dispatchPendingAnnouncement();}
            else web.loadUrl("http://localhost/index.html?native=1");
        }
    }
    private static boolean looksLikeImportantItemId(String value){return value!=null&&value.length()==36&&value.matches("[0-9a-fA-F-]{36}");}
    private static String scanImportanceExtras(Bundle bundle,int depth){
        if(bundle==null||depth>4)return null;
        for(String key:bundle.keySet()){
            Object value=bundle.get(key);
            if(value instanceof Bundle){String nested=scanImportanceExtras((Bundle)value,depth+1);if(nested!=null)return nested;}
            else if(value instanceof String){
                String text=(String)value;
                if("itemId".equals(key)&&looksLikeImportantItemId(text))return text;
                if(text.trim().startsWith("{")){try{String id=new JSONObject(text).optString("itemId","");if(looksLikeImportantItemId(id))return id;}catch(Exception ignored){}}
            }
        }
        return null;
    }
    private static boolean isAppMainPage(String url){
        if(url==null)return false;
        try{Uri uri=Uri.parse(url);String path=uri.getPath();return "localhost".equals(uri.getHost())&&(path==null||path.equals("/")||path.equals("/index.html"));}catch(Exception ignored){return false;}
    }
    private void captureImportantItem(Intent intent){
        if(intent==null)return;
        String id=null;
        try{id=intent.getStringExtra("itemId");}catch(Exception ignored){}
        if(!looksLikeImportantItemId(id))id=scanImportanceExtras(intent.getExtras(),0);
        if(!looksLikeImportantItemId(id)&&intent.getData()!=null){try{id=intent.getData().getQueryParameter("itemId");}catch(Exception ignored){}}
        if(looksLikeImportantItemId(id)){pendingImportantItemId=id;importantDispatchAttempts=0;}
    }
    private void dispatchPendingImportantItem(){
        if(pendingImportantItemId==null||web==null)return;
        if(importantDispatchAttempts++>20)return;
        final String id=pendingImportantItemId;
        String script="(function(){if(typeof window.iChatOpenImportantItem!=='function')return false;return window.iChatOpenImportantItem("+JSONObject.quote(id)+");})()";
        web.evaluateJavascript(script,new ValueCallback<String>(){
            @Override public void onReceiveValue(String value){
                if(web==null)return;
                if("true".equals(value)){if(id.equals(pendingImportantItemId))pendingImportantItemId=null;}
                else if(pendingImportantItemId!=null)pushHandler.postDelayed(new Runnable(){@Override public void run(){dispatchPendingImportantItem();}},300);
            }
        });
    }
    private static String scanAnnouncementExtras(Bundle bundle,int depth){
        if(bundle==null||depth>4)return null;
        for(String key:bundle.keySet()){
            Object value=bundle.get(key);
            if(value instanceof Bundle){String nested=scanAnnouncementExtras((Bundle)value,depth+1);if(nested!=null)return nested;}
            else if(value instanceof String){
                String text=(String)value;
                if("announcementId".equals(key)&&looksLikeImportantItemId(text))return text;
                if(text.trim().startsWith("{")){try{String id=new JSONObject(text).optString("announcementId","");if(looksLikeImportantItemId(id))return id;}catch(Exception ignored){}}
            }
        }
        return null;
    }
    private void captureAnnouncement(Intent intent){
        if(intent==null)return;
        String id=null;
        try{id=intent.getStringExtra("announcementId");}catch(Exception ignored){}
        if(!looksLikeImportantItemId(id))id=scanAnnouncementExtras(intent.getExtras(),0);
        if(!looksLikeImportantItemId(id)&&intent.getData()!=null){try{id=intent.getData().getQueryParameter("announcementId");}catch(Exception ignored){}}
        if(looksLikeImportantItemId(id)){pendingAnnouncementId=id;announcementDispatchAttempts=0;}
    }
    private void dispatchPendingAnnouncement(){
        if(pendingAnnouncementId==null||web==null)return;
        if(announcementDispatchAttempts++>20)return;
        final String id=pendingAnnouncementId;
        String script="(function(){if(typeof window.iChatOpenAnnouncement!=='function')return false;return window.iChatOpenAnnouncement("+JSONObject.quote(id)+");})()";
        web.evaluateJavascript(script,new ValueCallback<String>(){
            @Override public void onReceiveValue(String value){
                if(web==null)return;
                if("true".equals(value)){if(id.equals(pendingAnnouncementId))pendingAnnouncementId=null;}
                else if(pendingAnnouncementId!=null)pushHandler.postDelayed(new Runnable(){@Override public void run(){dispatchPendingAnnouncement();}},300);
            }
        });
    }
    @Override protected void onResume(){super.onResume();foreground=true;if(actions!=null)actions.onResume();if(web!=null)web.evaluateJavascript("window.iChatAppForeground&&window.iChatAppForeground()",null);pushHandler.removeCallbacks(pushSync);pushHandler.postDelayed(pushSync,1200);}
    @Override protected void onPause(){foreground=false;if(web!=null)web.evaluateJavascript("window.iChatAppBackground&&window.iChatAppBackground()",null);if(actions!=null)actions.onPause();pushHandler.removeCallbacks(pushSync);super.onPause();}
    @Override protected void onActivityResult(int request,int result,Intent data){super.onActivityResult(request,result,data);if(actions!=null)actions.onActivityResult(request,result,data);}
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] results){super.onRequestPermissionsResult(request,permissions,results);if(actions!=null)actions.onRequestPermissionsResult(request,permissions,results);}
    @Override public void onBackPressed() {
        if(web==null) {moveTaskToBack(true);return;}
        web.evaluateJavascript("(function(){var e=new CustomEvent('ichat-back',{cancelable:true});if(!window.dispatchEvent(e)||e.defaultPrevented)return true;var ds=document.querySelectorAll('dialog[open]');if(ds.length){ds[ds.length-1].close();return true;}var s=document.querySelector('.app-shell.chat-open');var b=document.querySelector('[data-action=back]');if(s&&b&&b.getClientRects().length){b.click();return true;}return false;})()",new ValueCallback<String>() {
            @Override public void onReceiveValue(String handled) {if(web!=null&&!isFinishing()&&!"true".equals(handled))moveTaskToBack(true);}
        });
    }
    @Override public void onSaveInstanceState(Bundle state){super.onSaveInstanceState(state);if(web!=null)web.saveState(state);}
    @Override public void onDestroy(){pushHandler.removeCallbacks(pushSync);if(Build.VERSION.SDK_INT>=33&&systemBackCallback!=null)BackApi33.remove(this,systemBackCallback);if(actions!=null){actions.destroy();actions=null;}if(web!=null){web.removeJavascriptInterface("iChatNative");web.destroy();web=null;}super.onDestroy();}
    private static final class BackApi33 {
        static Object install(MainActivity activity){android.window.OnBackInvokedCallback callback=activity::onBackPressed;activity.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,callback);return callback;}
        static void remove(Activity activity,Object callback){activity.getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback((android.window.OnBackInvokedCallback)callback);}
    }
}
