import React, { useEffect } from "react";
import {
  Alert,
  AppState,
  NativeEventEmitter,
  NativeModules,
} from "react-native";
import { useAuthContext } from "../../contexts/AuthContext";
import { supabase } from "../../lib/supabase";
import { transactionNotificationBridge } from "../../native/transactionNotifications";

const NotificationTransactionSync: React.FC = () => {
  const { user } = useAuthContext();

  useEffect(() => {
    const bridge = transactionNotificationBridge;
    if (!bridge) return;

    let active = true;
    let syncing = false;
    let syncRequested = false;
    let failureReported = false;

    const syncPendingTransactions = async () => {
      if (!user || !active) return;
      if (syncing) {
        syncRequested = true;
        return;
      }

      syncing = true;
      do {
        syncRequested = false;
        try {
          await bridge.setActiveUserId(user.id);
          const pending = await bridge.getPendingTransactions();
          for (const transaction of pending) {
            if (!active || transaction.userId !== user.id) continue;
            const { error } = await supabase.from("transactions").upsert(
              {
                user_id: transaction.userId,
                type: transaction.type,
                category: transaction.category,
                amount: transaction.amount,
                description: transaction.description,
                date: transaction.date,
                capture_key: transaction.id,
              },
              {
                onConflict: "user_id,capture_key",
                ignoreDuplicates: true,
              }
            );
            if (error) throw error;
            await bridge.acknowledgeTransaction(transaction.id);
          }
          failureReported = false;
        } catch (error) {
          console.error("Automatic notification transaction sync failed.", error);
          if (active && !failureReported) {
            Alert.alert(
              "Automatic capture needs attention",
              "A detected transaction is queued on this device but could not be saved. Check your connection and make sure the notification-capture migration has been applied. The app will retry when reopened."
            );
            failureReported = true;
          }
          syncRequested = false;
        }
      } while (syncRequested && active);
      syncing = false;
    };

    const setActiveUser = async () => {
      try {
        await bridge.setActiveUserId(user?.id ?? "");
        if (user) await syncPendingTransactions();
      } catch (error) {
        console.error("Could not initialize automatic transaction capture.", error);
        if (active && !failureReported) {
          Alert.alert(
            "Automatic capture unavailable",
            "The app could not initialize notification capture. Reopen the app to try again."
          );
          failureReported = true;
        }
      }
    };

    void setActiveUser();
    const appStateSubscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void syncPendingTransactions();
    });
    const emitter = new NativeEventEmitter(
      NativeModules.TransactionNotificationModule
    );
    const queueSubscription = emitter.addListener(
      "transactionCaptureQueueChanged",
      () => void syncPendingTransactions()
    );

    return () => {
      active = false;
      appStateSubscription.remove();
      queueSubscription.remove();
    };
  }, [user?.id]);

  return null;
};

export default NotificationTransactionSync;
