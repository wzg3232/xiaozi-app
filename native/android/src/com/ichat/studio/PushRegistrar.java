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

    private PushRegistrar(){}

    static SharedPreferences prefs(Context context){return context.getApplicationContext().getSharedPreferences(PREFS,Context.MODE_PRIVATE);}

    static void updateSession(Context context,String base,String token){
        if(base==null||token==null)return;
        base=base.trim();token=token.trim();
        if(base.isEmpty()||token.isEmpty())return;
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
            if(inFlight)return;
            inFlight=true;
            Thread thread=new Thread(()->{
                try{run(app);}catch(Exception error){Log.w("iChatPush","push registration failed",error);}
                finally{synchronized(LOCK){inFlight=false;}}
            },"iChatPushRegister");
            thread.setDaemon(true);
            thread.start();
        }
    }

    private static void run(Context context)throws Exception{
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
        String key=base+"|"+session+"|"+token+"|"+deviceId;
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
            byte[] bytes=payload.toString().getBytes(StandardCharsets.UTF_8);
            try(OutputStream output=connection.getOutputStream()){output.write(bytes);}
            int code=connection.getResponseCode();
            InputStream stream=code>=200&&code<300?connection.getInputStream():connection.getErrorStream();
            if(stream!=null)try(InputStream input=stream){byte[] buffer=new byte[256];while(input.read(buffer)>=0){/* drain */}}
            if(code>=200&&code<300){prefs.edit().putString("last_registered",key).apply();Log.i("iChatPush","Huawei push token registered");}
            else Log.w("iChatPush","Huawei push register HTTP "+code);
        }finally{if(connection!=null)connection.disconnect();}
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
