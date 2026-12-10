import { NativeModules, Platform } from "react-native";

export interface CapturedNotificationTransaction {
  id: string;
  userId: string;
  type: "income" | "expense";
  amount: number;
  category: string;
  description: string;
  date: string;
}

interface TransactionNotificationBridge {
  hasNotificationAccess(): Promise<boolean>;
  openNotificationSettings(): Promise<void>;
  setActiveUserId(userId: string): Promise<void>;
  getPendingTransactions(): Promise<CapturedNotificationTransaction[]>;
  acknowledgeTransaction(captureKey: string): Promise<void>;
}

export const transactionNotificationBridge: TransactionNotificationBridge | null =
  Platform.OS === "android"
    ? NativeModules.TransactionNotificationModule ?? null
    : null;
