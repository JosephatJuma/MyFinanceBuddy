package com.josephat.MyFinanceBuddy;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.provider.Settings;
import android.util.Log;

import androidx.annotation.NonNull;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.lang.ref.WeakReference;

public final class TransactionNotificationModule extends ReactContextBaseJavaModule {
  static final String PREFERENCES = "transaction_notification_capture";
  static final String KEY_ACTIVE_USER = "active_user_id";
  static final String KEY_PENDING = "pending_transactions";
  static final String KEY_PROCESSED = "processed_capture_keys";
  static final String QUEUE_EVENT = "transactionCaptureQueueChanged";
  private static final String TAG = "TransactionCapture";
  private static volatile WeakReference<ReactApplicationContext> reactContext =
      new WeakReference<>(null);

  TransactionNotificationModule(ReactApplicationContext context) {
    super(context);
    reactContext = new WeakReference<>(context);
  }

  @NonNull
  @Override
  public String getName() {
    return "TransactionNotificationModule";
  }

  @ReactMethod
  public void hasNotificationAccess(Promise promise) {
    try {
      String enabledListeners = Settings.Secure.getString(
          getReactApplicationContext().getContentResolver(),
          "enabled_notification_listeners");
      String component = new ComponentName(
          getReactApplicationContext(),
          TransactionNotificationListenerService.class).flattenToString();
      boolean enabled = false;
      if (enabledListeners != null) {
        for (String listener : enabledListeners.split(":")) {
          if (component.equals(listener)) {
            enabled = true;
            break;
          }
        }
      }
      promise.resolve(enabled);
    } catch (RuntimeException error) {
      promise.reject("notification_access_check_failed", error);
    }
  }

  @ReactMethod
  public void openNotificationSettings(Promise promise) {
    try {
      Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      getReactApplicationContext().startActivity(intent);
      promise.resolve(null);
    } catch (RuntimeException error) {
      promise.reject("notification_settings_unavailable", error);
    }
  }

  @ReactMethod
  public void setActiveUserId(String userId, Promise promise) {
    getReactApplicationContext()
        .getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
        .edit()
        .putString(KEY_ACTIVE_USER, userId == null ? "" : userId)
        .apply();
    promise.resolve(null);
  }

  @ReactMethod
  public void getPendingTransactions(Promise promise) {
    try {
      JSONArray pending = readPending(getReactApplicationContext());
      WritableArray result = Arguments.createArray();
      for (int index = 0; index < pending.length(); index++) {
        JSONObject item = pending.getJSONObject(index);
        WritableMap map = Arguments.createMap();
        map.putString("id", item.getString("id"));
        map.putString("userId", item.getString("userId"));
        map.putString("type", item.getString("type"));
        map.putDouble("amount", item.getDouble("amount"));
        map.putString("category", item.getString("category"));
        map.putString("description", item.getString("description"));
        map.putString("date", item.getString("date"));
        result.pushMap(map);
      }
      promise.resolve(result);
    } catch (JSONException error) {
      promise.reject("notification_queue_read_failed", error);
    }
  }

  @ReactMethod
  public void acknowledgeTransaction(String captureKey, Promise promise) {
    try {
      acknowledge(getReactApplicationContext(), captureKey);
      promise.resolve(null);
    } catch (JSONException error) {
      promise.reject("notification_queue_update_failed", error);
    }
  }

  @ReactMethod
  public void addListener(String eventName) {
  }

  @ReactMethod
  public void removeListeners(double count) {
  }

  static synchronized boolean enqueueTransaction(Context context, JSONObject transaction)
      throws JSONException {
    String captureKey = transaction.getString("id");
    JSONArray pending = readPending(context);
    JSONArray processed = readProcessed(context);
    if (containsId(pending, captureKey) || containsId(processed, captureKey)) {
      return false;
    }

    pending.put(transaction);
    context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
        .edit()
        .putString(KEY_PENDING, pending.toString())
        .apply();
    notifyQueueChanged();
    return true;
  }

  private static synchronized void acknowledge(Context context, String captureKey)
      throws JSONException {
    JSONArray pending = readPending(context);
    JSONArray remaining = new JSONArray();
    boolean found = false;
    for (int index = 0; index < pending.length(); index++) {
      JSONObject item = pending.getJSONObject(index);
      if (captureKey.equals(item.optString("id"))) {
        found = true;
      } else {
        remaining.put(item);
      }
    }
    if (!found) {
      return;
    }

    JSONArray processed = readProcessed(context);
    processed.put(captureKey);
    while (processed.length() > 1000) {
      processed = removeFirst(processed);
    }

    context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
        .edit()
        .putString(KEY_PENDING, remaining.toString())
        .putString(KEY_PROCESSED, processed.toString())
        .apply();
  }

  private static JSONArray readPending(Context context) throws JSONException {
    String json = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
        .getString(KEY_PENDING, "[]");
    return new JSONArray(json);
  }

  private static JSONArray readProcessed(Context context) throws JSONException {
    String json = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
        .getString(KEY_PROCESSED, "[]");
    return new JSONArray(json);
  }

  private static JSONArray removeFirst(JSONArray source) throws JSONException {
    JSONArray result = new JSONArray();
    for (int index = 1; index < source.length(); index++) {
      result.put(source.getString(index));
    }
    return result;
  }

  private static boolean containsId(JSONArray items, String id) throws JSONException {
    for (int index = 0; index < items.length(); index++) {
      Object item = items.get(index);
      if (item instanceof JSONObject && id.equals(((JSONObject) item).optString("id"))) {
        return true;
      }
      if (item instanceof String && id.equals(item)) {
        return true;
      }
    }
    return false;
  }

  private static void notifyQueueChanged() {
    ReactApplicationContext context = reactContext.get();
    if (context == null) {
      return;
    }
    try {
      context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
          .emit(QUEUE_EVENT, null);
    } catch (RuntimeException error) {
      Log.w(TAG, "Could not notify the running app about a queued transaction.", error);
    }
  }
}
