import React, { useState } from "react";
import {
  Alert,
  PermissionsAndroid,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import {
  ActivityIndicator,
  Button,
  Card,
  Chip,
  Text,
} from "react-native-paper";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import * as ImagePicker from "expo-image-picker";
import TextRecognition from "@react-native-ml-kit/text-recognition";
import SmsAndroid from "react-native-get-sms-android";
import { TransactionsStackParamList } from "../../navigation/types";
import { useThemeContext } from "../../contexts/ThemeContext";
import { useAuthContext } from "../../contexts/AuthContext";
import { supabase } from "../../lib/supabase";
import {
  ExpenseType,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  SAVING_CATEGORIES,
  INVESTMENT_CATEGORIES,
} from "../../types/finance";
import TextInput from "../../components/forms/TextInput";
import SelectInput from "../../components/forms/SelectInput";
import DateInput from "../../components/forms/DateInput";
import Header from "../../components/reusable/Header";
import {
  getCategoriesForTransactionType,
  parseReceiptText,
  parseTransactionMessage,
} from "../../utils/transactionCapture";

type Props = NativeStackScreenProps<
  TransactionsStackParamList,
  "AddTransaction"
>;

interface SmsCandidate {
  id: string;
  address: string;
  date: number;
  body: string;
  amount: number;
  type: "income" | "expense";
  description: string;
}

const CATEGORIES = {
  expense: EXPENSE_CATEGORIES,
  income: INCOME_CATEGORIES,
  saving: SAVING_CATEGORIES,
  investment: INVESTMENT_CATEGORIES,
};

const TRANSACTION_TYPES: { label: string; value: ExpenseType }[] = [
  { label: "Expense", value: "expense" },
  { label: "Income", value: "income" },
  { label: "Save", value: "saving" },
  { label: "Withdraw savings", value: "saving_withdrawal" },
  { label: "Invest", value: "investment" },
];

const AddTransactionScreen: React.FC<Props> = ({ navigation }) => {
  const { theme } = useThemeContext();
  const { user } = useAuthContext();

  const [type, setType] = useState<ExpenseType>("expense");
  const [category, setCategory] = useState(EXPENSE_CATEGORIES[0]);
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [date, setDate] = useState(new Date().toISOString().split("T")[0]);
  const [smsText, setSmsText] = useState("");
  const [smsCandidates, setSmsCandidates] = useState<SmsCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [readingReceipt, setReadingReceipt] = useState(false);
  const [receiptScanMessage, setReceiptScanMessage] = useState("");
  const [loadingSms, setLoadingSms] = useState(false);
  const [error, setError] = useState("");

  const changeType = (newType: ExpenseType) => {
    setType(newType);
    setCategory(
      newType === "saving_withdrawal"
        ? SAVING_CATEGORIES[0]
        : getCategoriesForTransactionType(newType, CATEGORIES)[0]
    );
  };

  const handlePickReceipt = async (useCamera: boolean) => {
    setError("");
    setReceiptScanMessage("");
    let result: ImagePicker.ImagePickerResult;
    try {
      result = useCamera
        ? await ImagePicker.launchCameraAsync({
            mediaTypes: ["images"],
            quality: 0.85,
          })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ["images"],
            quality: 0.85,
          });
    } catch (pickerError) {
      console.error("Could not open receipt picker:", pickerError);
      setError("Unable to open the camera or photo library.");
      return;
    }

    if (result.canceled || !result.assets[0]) return;

    const asset = result.assets[0];
    setReadingReceipt(true);
    try {
      const recognition = await TextRecognition.recognize(asset.uri);
      const extracted = parseReceiptText(recognition.text);
      setReceiptScanMessage(
        "Image read on this device only. Review the extracted details; the image is not saved."
      );

      if (extracted.amount !== null) setAmount(String(extracted.amount));
      if (extracted.date) setDate(extracted.date);
      if (extracted.merchant && !description.trim()) {
        setDescription(extracted.merchant);
      }

      if (extracted.amount === null) {
        setError(
          "The receipt image is ready, but we could not confidently read an amount. Please enter it manually."
        );
      }
    } catch (recognitionError) {
      console.error("Receipt text recognition failed:", recognitionError);
      setError(
        "Text could not be read from this image. You can still enter the transaction details manually."
      );
      setReceiptScanMessage("The image was not uploaded or saved.");
    } finally {
      setReadingReceipt(false);
    }
  };

  const parseMessage = (message: string) => {
    const parsed = parseTransactionMessage(message);
    if (parsed.amount !== null) setAmount(String(parsed.amount));
    if (parsed.type) changeType(parsed.type);
    if (parsed.description && !description.trim()) {
      setDescription(parsed.description);
    }
    if (parsed.amount === null || parsed.type === null) {
      setError(
        "We could not identify both the amount and direction. Review the message and fill in any missing details."
      );
    } else {
      setError("");
    }
  };

  const handleReadSmsInbox = async () => {
    if (Platform.OS !== "android") {
      Alert.alert(
        "SMS inbox unavailable",
        "iOS does not allow apps to read your SMS inbox. Paste a transaction message above instead."
      );
      return;
    }

    setLoadingSms(true);
    setError("");
    try {
      const permission = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.READ_SMS,
        {
          title: "Allow transaction SMS import",
          message:
            "MyFinanceBuddy will scan recent SMS on this device for transaction-like messages. Matching messages stay on this device until you choose one; nothing is imported automatically.",
          buttonPositive: "Allow",
          buttonNegative: "Not now",
        }
      );
      if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
        setError("SMS permission was not granted.");
        return;
      }

      await new Promise<void>((resolve, reject) => {
        SmsAndroid.list(
          JSON.stringify({ box: "inbox", indexFrom: 0, maxCount: 100 }),
          (readError) => reject(new Error(readError)),
          (_count, result) => {
            try {
              const messages: {
                _id: number;
                address: string;
                date: number;
                body: string;
              }[] = JSON.parse(result);
              const candidates = messages.flatMap((message) => {
                const parsed = parseTransactionMessage(message.body);
                return parsed.amount !== null && parsed.type
                  ? [
                      {
                        id: String(message._id),
                        address: message.address,
                        date: message.date,
                        body: message.body,
                        amount: parsed.amount,
                        type: parsed.type,
                        description: parsed.description,
                      },
                    ]
                  : [];
              });
              setSmsCandidates(candidates);
              if (!candidates.length) {
                setError(
                  "No recent messages looked like transactions. You can paste a message above."
                );
              }
              resolve();
            } catch (parseError) {
              reject(parseError);
            }
          }
        );
      });
    } catch (smsError) {
      console.error("SMS inbox import failed:", smsError);
      setError("Unable to read SMS messages on this device.");
    } finally {
      setLoadingSms(false);
    }
  };

  const useSmsCandidate = (candidate: SmsCandidate) => {
    setAmount(String(candidate.amount));
    changeType(candidate.type);
    setDate(new Date(candidate.date).toISOString().split("T")[0]);
    setSmsText(candidate.body);
    if (candidate.description && !description.trim()) {
      setDescription(candidate.description);
    }
    setError("");
  };

  const handleSubmit = async () => {
    if (!user) {
      setError("Please sign in before saving a transaction.");
      return;
    }

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError("Please enter a valid amount greater than zero.");
      return;
    }
    if (!category) {
      setError("Please select a category.");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const { error: insertError } = await supabase.from("transactions").insert({
        user_id: user.id,
        type,
        category,
        amount: parsedAmount,
        description: description.trim(),
        date,
      });

      if (insertError) throw insertError;

      Alert.alert("Saved", "Transaction added successfully.", [
        { text: "OK", onPress: () => navigation.goBack() },
      ]);
    } catch (submitError) {
      console.error("Error adding transaction:", submitError);
      const message =
        submitError instanceof Error
          ? submitError.message
          : "Failed to add transaction";
      setError(message);
      Alert.alert("Could not save transaction", message);
    } finally {
      setLoading(false);
    }
  };

  const categoryOptions = getCategoriesForTransactionType(
    type,
    CATEGORIES
  ).map((item) => ({ label: item, value: item }));

  return (
    <View
      style={[styles.container, { backgroundColor: theme.colors.background }]}
    >
      <Header title="Add Transaction" />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <Card style={styles.card}>
          <Card.Content>
            <Text variant="titleLarge" style={styles.title}>
              Track a transaction
            </Text>
            <Text variant="bodyMedium" style={styles.subtitle}>
              Add it manually, scan a receipt, or review a transaction message.
            </Text>

            <Text variant="labelLarge" style={styles.label}>
              Transaction type
            </Text>
            <View style={styles.typeOptions}>
              {TRANSACTION_TYPES.map((option) => (
                <Chip
                  key={option.value}
                  selected={type === option.value}
                  onPress={() => changeType(option.value)}
                  style={styles.typeChip}
                >
                  {option.label}
                </Chip>
              ))}
            </View>

            <SelectInput
              options={categoryOptions}
              label="Category"
              mode="outlined"
              value={category}
              onChangeText={setCategory}
            />
            <TextInput
              label="Amount (UGX)"
              mode="outlined"
              value={amount}
              onChangeText={setAmount}
              keyboardType="decimal-pad"
              placeholder="0"
              style={styles.input}
            />
            <DateInput
              label="Date"
              mode="outlined"
              value={date}
              onChangeText={setDate}
            />
            <TextInput
              label="Description (optional)"
              mode="outlined"
              value={description}
              onChangeText={setDescription}
              placeholder="Merchant or a short note"
              multiline
              numberOfLines={3}
              maxLength={400}
              style={styles.input}
            />

            <View style={styles.section}>
              <Text variant="titleMedium" style={styles.sectionTitle}>
                Receipt
              </Text>
              <Text variant="bodySmall" style={styles.helper}>
                The image is read on this device only; it is not uploaded or
                saved. Review the suggested details before saving.
              </Text>
              <View style={styles.buttonRow}>
                <Button
                  mode="outlined"
                  icon="image-plus"
                  onPress={() => handlePickReceipt(false)}
                  disabled={loading || readingReceipt}
                  style={styles.flexButton}
                >
                  Choose photo
                </Button>
                <Button
                  mode="outlined"
                  icon="camera"
                  onPress={() => handlePickReceipt(true)}
                  disabled={loading || readingReceipt}
                  style={styles.flexButton}
                >
                  Take photo
                </Button>
              </View>
              {readingReceipt && (
                <View style={styles.statusRow}>
                  <ActivityIndicator size="small" />
                  <Text variant="bodySmall">Reading receipt on device…</Text>
                </View>
              )}
              {receiptScanMessage ? (
                <Text variant="bodySmall" style={styles.helper}>
                  {receiptScanMessage}
                </Text>
              ) : null}
            </View>

            <View style={styles.section}>
              <Text variant="titleMedium" style={styles.sectionTitle}>
                Import from a transaction message
              </Text>
              <Text variant="bodySmall" style={styles.helper}>
                Paste a bank or mobile money SMS. We only suggest an amount and
                direction; nothing is saved until you review and submit.
              </Text>
              <TextInput
                label="Transaction message"
                mode="outlined"
                value={smsText}
                onChangeText={setSmsText}
                placeholder="Paste the message here"
                multiline
                numberOfLines={3}
                style={styles.input}
              />
              <View style={styles.buttonRow}>
                <Button
                  mode="outlined"
                  icon="text-search"
                  onPress={() => parseMessage(smsText)}
                  disabled={!smsText.trim() || loading}
                  style={styles.flexButton}
                >
                  Parse message
                </Button>
                {Platform.OS === "android" && (
                  <Button
                    mode="outlined"
                    icon="message-text"
                    onPress={handleReadSmsInbox}
                    loading={loadingSms}
                    disabled={loadingSms || loading}
                    style={styles.flexButton}
                  >
                    Read recent SMS
                  </Button>
                )}
              </View>
              {smsCandidates.map((candidate) => (
                <Card key={candidate.id} style={styles.candidateCard}>
                  <Card.Content>
                    <Text variant="labelMedium">
                      {candidate.address || "SMS"} ·{" "}
                      {new Date(candidate.date).toLocaleDateString()}
                    </Text>
                    <Text variant="bodySmall" numberOfLines={2}>
                      {candidate.body}
                    </Text>
                    <Button
                      compact
                      mode="contained-tonal"
                      onPress={() => useSmsCandidate(candidate)}
                      style={styles.candidateButton}
                    >
                      Use {candidate.type} · UGX{" "}
                      {candidate.amount.toLocaleString()}
                    </Button>
                  </Card.Content>
                </Card>
              ))}
            </View>

            {error ? (
              <Text variant="bodySmall" style={styles.error}>
                {error}
              </Text>
            ) : null}

            <View style={styles.buttonRow}>
              <Button
                mode="outlined"
                onPress={() => navigation.goBack()}
                disabled={loading}
                style={styles.flexButton}
              >
                Cancel
              </Button>
              <Button
                mode="contained"
                onPress={handleSubmit}
                loading={loading}
                disabled={loading || readingReceipt}
                style={styles.flexButton}
              >
                Save transaction
              </Button>
            </View>
          </Card.Content>
        </Card>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { padding: 16, paddingBottom: 36 },
  card: { borderRadius: 18 },
  title: { fontWeight: "700" },
  subtitle: { opacity: 0.7, marginTop: 4, marginBottom: 20 },
  label: { marginBottom: 8 },
  typeOptions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  typeChip: { marginBottom: 4 },
  input: { marginTop: 12 },
  section: { marginTop: 24 },
  sectionTitle: { fontWeight: "600", marginBottom: 4 },
  helper: { opacity: 0.65, lineHeight: 18, marginBottom: 8 },
  buttonRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
  flexButton: { flexGrow: 1 },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 12,
  },
  candidateCard: { marginTop: 8 },
  candidateButton: { alignSelf: "flex-start", marginTop: 4 },
  error: { color: "#b3261e", marginTop: 16 },
});

export default AddTransactionScreen;
