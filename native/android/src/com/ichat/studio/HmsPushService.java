package com.ichat.studio;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;
import com.huawei.hms.push.HmsMessageService;
import com.huawei.hms.push.RemoteMessage;

/** Receives Huawei Push Kit token updates and data messages. */
public final class HmsPushService extends HmsMessageService {
    private static final String PREFS="ichat_push",KEY_TOKEN="huawei_token";
    static SharedPreferences prefs(Context context){return context.getApplicationContext().getSharedPreferences(PREFS,Context.MODE_PRIVATE);}
    static String savedToken(Context context){return prefs(context).getString(KEY_TOKEN,"");}
    static void saveToken(Context context,String token){if(token!=null&&!token.isEmpty())prefs(context).edit().putString(KEY_TOKEN,token).apply();}
    @Override public void onNewToken(String token){
        super.onNewToken(token);
        saveToken(this,token);
        PushRegistrar.schedule(this);
    }
    @Override public void onTokenError(Exception error){Log.w("iChatPush","Huawei token error",error);}
    @Override public void onMessageReceived(RemoteMessage message){Log.i("iChatPush","Huawei data message received");}
}
