package com.ichat.studio;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;
import com.huawei.agconnect.config.AGConnectServicesConfig;
import com.huawei.hms.aaid.HmsInstanceId;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.json.JSONObject;

/** Obtains the Huawei push token and registers this device with the iChat server. */
final class PushRegistrar {
    private static final String PREFS="ichat_push";
    private static final Object LOCK=new Object();
    private static final long TOKEN_CHECK_INTERVAL=5*60*1000L;
    private static boolean inFlight;
    private static volatile long lastTokenCheck;
    private static boolean signedOut;
    private static String signedOutSession="";

    private PushRegistrar(){}

    static SharedPreferences prefs(Context context){return context.getApplicationContext().getSharedPreferences(PREFS,Context.MODE_PRIVATE);}

    static void updateSession(Context context,String base,String token){
        if(base==null||token==null)return;
        base=base.trim();token=token.trim();
        if(base.isEmpty()||token.isEmpty())return;
        synchronized(LOCK){
            if(signedOut){
                if(token.equals(signedOutSession))return;
                signedOut=false;signedOutSession="";
            }
        }
        SharedPreferences prefs=prefs(context);
        boolean changed=!base.equals(prefs.getString("session_base",""))||!token.equals(prefs.getString("session_token",""));
        if(changed){
            prefs.edit().putString("session_base",base).putString("session_token",token).apply();
            Log.i("iChatPush","session synced for push registration");
        }
        schedule(context);
    }

    static void schedule(Context context){
        final Context app=context.getApplicationContext();
        synchronized(LOCK){
            if(inFlight||signedOut)return;
            inFlight=true;
            Thread thread=new Thread(()->{
                try{run(app);}catch(Exception error){Log.w("iChatPush","push registration failed",error);}
                finally{synchronized(LOCK){inFlight=false;LOCK.notifyAll();}}
            },"iChatPushRegister");
            thread.setDaemon(true);
            thread.start();
        }
    }

    private static void run(Context context)throws Exception{
        synchronized(LOCK){if(signedOut)return;}
        SharedPreferences prefs=prefs(context);
        String base=prefs.getString("session_base",""),session=prefs.getString("session_token","");
        if(base.isEmpty()||session.isEmpty())return;
        String token=HmsPushService.savedToken(context);
        String deviceId=deviceId(context);
        long now=System.currentTimeMillis();
        if(token.isEmpty()||now-lastTokenCheck>TOKEN_CHECK_INTERVAL){
            String current=requestToken(context);
            if(!current.isEmpty()){
                if(!current.equals(token))Log.i("iChatPush","Huawei push token refreshed");
                token=current;
            }
            lastTokenCheck=now;
        }
        if(token.isEmpty())return;
        String key=base+"|"+session+"|"+token+"|"+deviceId+"|chat-prompt-2";
        if(key.equals(prefs.getString("last_registered","")))return;
        HttpURLConnection connection=null;
        try{
            connection=(HttpURLConnection)new URL(base.replaceAll("/+$","")+"/api/push/register").openConnection();
            connection.setConnectTimeout(8000);
            connection.setReadTimeout(10000);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Content-Type","application/json; charset=utf-8");
            connection.setRequestProperty("Authorization","Bearer "+session);
            connection.setDoOutput(true);
            JSONObject payload=new JSONObject();
            payload.put("brand","huawei");
            payload.put("token",token);
            payload.put("deviceId",deviceId);
            payload.put("deviceName",(Build.MANUFACTURER+" "+Build.MODEL).trim());
            payload.put("chatPromptSound",true);
            byte[] bytes=payload.toString().getBytes(StandardCharsets.UTF_8);
            try(OutputStream output=connection.getOutputStream()){output.write(bytes);}
            int code=connection.getResponseCode();
            InputStream stream=code>=200&&code<300?connection.getInputStream():connection.getErrorStream();
            if(stream!=null)try(InputStream input=stream){byte[] buffer=new byte[256];while(input.read(buffer)>=0){/* drain */}}
            if(code>=200&&code<300){
                prefs.edit().putString("last_registered",key).putString("registered_token",token).apply();
                SharedPreferences promptPrefs=context.getSharedPreferences("ichat_prompt_channels",Context.MODE_PRIVATE);
                if(!promptPrefs.getBoolean("legacy_huawei_reset_v1",false)&&PromptChannels.resetLegacyHuaweiChannels(context)>=0){
                    promptPrefs.edit().putBoolean("legacy_huawei_reset_v1",true).apply();
                }
                Log.i("iChatPush","Huawei push token registered");
            }
            else Log.w("iChatPush","Huawei push register HTTP "+code);
        }finally{if(connection!=null)connection.disconnect();}
    }

    static boolean unregister(Context context){
        final Context app=context.getApplicationContext();
        final SharedPreferences prefs=prefs(app);
        String base,session,pushToken;
        synchronized(LOCK){
            base=prefs.getString("session_base","").trim();
            session=prefs.getString("session_token","").trim();
            pushToken=prefs.getString("registered_token","");
            if(pushToken.isEmpty())pushToken=HmsPushService.savedToken(app);
            signedOut=true;
            signedOutSession=session;
            if(base.isEmpty()||session.isEmpty()){
                prefs.edit().remove("last_registered").remove("registered_token").remove("session_base").remove("session_token").apply();
                return true;
            }
            long deadline=System.currentTimeMillis()+5000;
            while(inFlight){
                long remaining=deadline-System.currentTimeMillis();
                if(remaining<=0)break;
                try{LOCK.wait(remaining);}catch(InterruptedException error){Thread.currentThread().interrupt();break;}
            }
            inFlight=true;
            prefs.edit().remove("last_registered").remove("registered_token").remove("session_base").remove("session_token").apply();
        }
        boolean ok=true;
        HttpURLConnection connection=null;
        try{
            if(!pushToken.isEmpty()){
                connection=(HttpURLConnection)new URL(base.replaceAll("/+$","")+"/api/push/unregister").openConnection();
                connection.setConnectTimeout(5000);
                connection.setReadTimeout(5000);
                connection.setRequestMethod("POST");
                connection.setRequestProperty("Content-Type","application/json; charset=utf-8");
                connection.setRequestProperty("Authorization","Bearer "+session);
                connection.setDoOutput(true);
                JSONObject payload=new JSONObject();
                payload.put("brand","huawei");
                payload.put("token",pushToken);
                try(OutputStream output=connection.getOutputStream()){output.write(payload.toString().getBytes(StandardCharsets.UTF_8));}
                int code=connection.getResponseCode();
                InputStream stream=code>=200&&code<300?connection.getInputStream():connection.getErrorStream();
                if(stream!=null)try(InputStream input=stream){byte[] buffer=new byte[256];while(input.read(buffer)>=0){/* drain */}}
                ok=code>=200&&code<300;
                if(!ok)Log.w("iChatPush","Huawei push unregister HTTP "+code);
            }
        }catch(Exception error){ok=false;Log.w("iChatPush","Huawei push unregister failed",error);}
        finally{
            if(connection!=null)connection.disconnect();
            synchronized(LOCK){inFlight=false;LOCK.notifyAll();}
        }
        return ok;
    }

    private static String deviceId(Context context){
        try{
            String id=Settings.Secure.getString(context.getContentResolver(),Settings.Secure.ANDROID_ID);
            if(id!=null&&!id.trim().isEmpty())return id.trim();
        }catch(Exception error){Log.w("iChatPush","Huawei push device id unavailable",error);}
        SharedPreferences prefs=prefs(context);
        String id=prefs.getString("device_id","");
        if(id.isEmpty()){id=UUID.randomUUID().toString();prefs.edit().putString("device_id",id).apply();}
        return id;
    }

    private static String requestToken(Context context){
        try{
            String appId=AGConnectServicesConfig.fromContext(context).getString("client/app_id");
            if(appId==null||appId.isEmpty())return "";
            String token=HmsInstanceId.getInstance(context).getToken(appId,"HCM");
            if(token!=null&&!token.isEmpty()){HmsPushService.saveToken(context,token);return token;}
        }catch(Exception error){Log.w("iChatPush","Huawei push token not available",error);}
        return "";
    }
}
