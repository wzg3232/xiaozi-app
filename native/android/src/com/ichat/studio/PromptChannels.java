package com.ichat.studio;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.util.Log;

/** Chat notification channel using the same short prompt tone as the foreground message alert. */
final class PromptChannels {
    static final String CHAT = "ichat_chat_prompt";
    private static final String CHAT_NAME = "小紫在聊天消息";
    private static final String LEGACY_PUSH_PREFIX = "com.huawei.android.pushagent";

    private PromptChannels() {
    }

    static Uri soundUri(Context context) {
        return Uri.parse("android.resource://" + context.getPackageName() + "/" + R.raw.ichat_prompt);
    }

    static AudioAttributes soundAttributes() {
        return new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
    }

    static void ensure(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(CHAT, CHAT_NAME, NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription("聊天消息提醒");
        channel.setSound(soundUri(context), soundAttributes());
        manager.createNotificationChannel(channel);
    }

    /**
     * Removes the Huawei-owned default push channel once so the next service/communication
     * notification can create it with the custom first-push sound. Local app channels are untouched.
     */
    static int resetLegacyHuaweiChannels(Context context) {
        if (Build.VERSION.SDK_INT < 26) return 0;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return -1;
        int removed = 0;
        try {
            for (NotificationChannel channel : manager.getNotificationChannels()) {
                String id = channel.getId();
                if (id == null || !id.startsWith(LEGACY_PUSH_PREFIX) || id.startsWith(LEGACY_PUSH_PREFIX + ".low")) continue;
                if (channel.getImportance() < NotificationManager.IMPORTANCE_DEFAULT) continue;
                manager.deleteNotificationChannel(id);
                removed++;
            }
        } catch (Exception error) {
            Log.w("iChatPush", "Failed to reset legacy Huawei push channels", error);
            return -1;
        }
        Log.i("iChatPush", "Legacy Huawei push channels removed: " + removed);
        return removed;
    }
}
