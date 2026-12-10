import React, { useCallback, useState } from "react";
import { Alert, ScrollView, StyleSheet, View } from "react-native";
import {
  ActivityIndicator,
  Button,
  Card,
  Chip,
  Divider,
  SegmentedButtons,
  Text,
  TextInput,
} from "react-native-paper";
import { useFocusEffect } from "@react-navigation/native";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { TransactionsStackParamList } from "../../navigation/types";
import { MoneyLoan } from "../../types";
import { useThemeContext } from "../../contexts/ThemeContext";
import { useAuthContext } from "../../contexts/AuthContext";
import { useFinance } from "../../contexts/FinanceContext";
import { supabase } from "../../lib/supabase";
import DateInput from "../../components/forms/DateInput";
import Header from "../../components/reusable/Header";

type Props = NativeStackScreenProps<
  TransactionsStackParamList,
  "MoneyLoans"
>;

interface LoanRepayment {
  id: string;
  loan_id: string;
  amount: number;
  date: string;
}

const today = () => new Date().toISOString().split("T")[0];

const MoneyLoansScreen: React.FC<Props> = () => {
  const { theme } = useThemeContext();
  const { user } = useAuthContext();
  const { formatCurrency } = useFinance();

  const [loans, setLoans] = useState<MoneyLoan[]>([]);
  const [repayments, setRepayments] = useState<LoanRepayment[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [direction, setDirection] = useState<"lent" | "borrowed">("lent");
  const [person, setPerson] = useState("");
  const [principal, setPrincipal] = useState("");
  const [loanDate, setLoanDate] = useState(today());
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");
  const [repaymentLoan, setRepaymentLoan] = useState<MoneyLoan | null>(null);
  const [repaymentAmount, setRepaymentAmount] = useState("");
  const [error, setError] = useState("");

  const loadLoans = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const [
        { data: loanRows, error: loanError },
        { data: repaymentRows, error: repaymentError },
      ] = await Promise.all([
        supabase
          .from("money_loans")
          .select("*")
          .eq("user_id", user.id)
          .order("date", { ascending: false }),
        supabase
          .from("loan_repayments")
          .select("id, loan_id, amount, date")
          .eq("user_id", user.id)
          .order("date", { ascending: false }),
      ]);

      if (loanError) throw loanError;
      if (repaymentError) throw repaymentError;

      setLoans(
        (loanRows ?? []).map((row) => ({
          id: row.id,
          user_id: row.user_id,
          direction: row.direction,
          person: row.person,
          principal: Number(row.principal),
          amount_paid: Number(row.amount_paid),
          date: row.date,
          due_date: row.due_date,
          notes: row.notes,
        }))
      );
      setRepayments(
        (repaymentRows ?? []).map((row) => ({
          id: row.id,
          loan_id: row.loan_id,
          amount: Number(row.amount),
          date: row.date,
        }))
      );
    } catch (loadError) {
      console.error("Error loading lending and borrowing records:", loadError);
      Alert.alert("Unable to load records", "Please try again.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useFocusEffect(
    useCallback(() => {
      void loadLoans();
    }, [loadLoans])
  );

  const resetForm = () => {
    setPerson("");
    setPrincipal("");
    setLoanDate(today());
    setDueDate("");
    setNotes("");
    setDirection("lent");
    setError("");
  };

  const saveLoan = async () => {
    if (!user) {
      setError("Sign in to save this record.");
      return;
    }
    const parsedPrincipal = Number(principal);
    if (!person.trim()) {
      setError("Enter the person's name.");
      return;
    }
    if (!Number.isFinite(parsedPrincipal) || parsedPrincipal <= 0) {
      setError("Enter an amount greater than zero.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      const { error: insertError } = await supabase.from("money_loans").insert({
        user_id: user.id,
        direction,
        person: person.trim(),
        principal: parsedPrincipal,
        amount_paid: 0,
        date: loanDate.split("T")[0],
        due_date: dueDate ? dueDate.split("T")[0] : null,
        notes: notes.trim() || null,
      });
      if (insertError) throw insertError;

      setShowForm(false);
      resetForm();
      await loadLoans();
    } catch (saveError) {
      console.error("Error saving lending or borrowing record:", saveError);
      setError(
        saveError instanceof Error
          ? saveError.message
          : "Unable to save this record."
      );
    } finally {
      setSaving(false);
    }
  };

  const saveRepayment = async () => {
    if (!user || !repaymentLoan) return;
    const amount = Number(repaymentAmount);
    const outstanding = Math.max(
      repaymentLoan.principal - repaymentLoan.amount_paid,
      0
    );
    if (!Number.isFinite(amount) || amount <= 0 || amount > outstanding) {
      setError(
        `Enter a repayment greater than 0 and no more than ${outstanding}.`
      );
      return;
    }

    setSaving(true);
    setError("");
    try {
      const { error: repaymentError } = await supabase.rpc(
        "record_loan_repayment",
        {
          p_loan_id: repaymentLoan.id,
          p_amount: amount,
          p_date: today(),
        }
      );
      if (repaymentError) throw repaymentError;

      setRepaymentLoan(null);
      setRepaymentAmount("");
      await loadLoans();
    } catch (repaymentError) {
      console.error("Error saving loan repayment:", repaymentError);
      setError(
        repaymentError instanceof Error
          ? repaymentError.message
          : "Unable to save repayment."
      );
    } finally {
      setSaving(false);
    }
  };

  const outstandingByDirection = (loanDirection: "lent" | "borrowed") =>
    loans
      .filter((loan) => loan.direction === loanDirection)
      .reduce(
        (total, loan) =>
          total + Math.max(loan.principal - loan.amount_paid, 0),
        0
      );

  const repaymentsForLoan = (loanId: string) =>
    repayments.filter((repayment) => repayment.loan_id === loanId);

  return (
    <View
      style={[styles.container, { backgroundColor: theme.colors.background }]}
    >
      <Header title="Lent & borrowed" />
      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator size="large" color={theme.colors.primary} />
          <Text style={styles.loadingText}>Loading records…</Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          <Text variant="bodyMedium" style={styles.intro}>
            Keep personal loans separate from income and expenses, with
            repayments and balances tracked here.
          </Text>

          <View style={styles.summaryRow}>
            <Card style={[styles.summaryCard, styles.lentCard]}>
              <Card.Content>
                <Text variant="labelLarge">Owed to you</Text>
                <Text variant="titleLarge" style={styles.summaryAmount}>
                  {formatCurrency(outstandingByDirection("lent"))}
                </Text>
              </Card.Content>
            </Card>
            <Card style={[styles.summaryCard, styles.borrowedCard]}>
              <Card.Content>
                <Text variant="labelLarge">You owe</Text>
                <Text variant="titleLarge" style={styles.summaryAmount}>
                  {formatCurrency(outstandingByDirection("borrowed"))}
                </Text>
              </Card.Content>
            </Card>
          </View>

          {!showForm ? (
            <Button
              mode="contained"
              icon="plus"
              onPress={() => {
                setRepaymentLoan(null);
                setShowForm(true);
              }}
              style={styles.addButton}
            >
              Add lent or borrowed money
            </Button>
          ) : (
            <Card style={styles.formCard}>
              <Card.Content>
                <Text variant="titleLarge" style={styles.formTitle}>
                  New record
                </Text>
                <SegmentedButtons
                  value={direction}
                  onValueChange={(value) => {
                    if (value === "lent" || value === "borrowed") {
                      setDirection(value);
                    }
                  }}
                  buttons={[
                    { value: "lent", label: "I lent" },
                    { value: "borrowed", label: "I borrowed" },
                  ]}
                />
                <TextInput
                  label="Person"
                  value={person}
                  onChangeText={setPerson}
                  mode="outlined"
                  style={styles.input}
                />
                <TextInput
                  label="Amount (UGX)"
                  value={principal}
                  onChangeText={setPrincipal}
                  keyboardType="decimal-pad"
                  mode="outlined"
                  style={styles.input}
                />
                <DateInput
                  label="Date"
                  value={loanDate}
                  onChangeText={setLoanDate}
                  mode="outlined"
                />
                <DateInput
                  label="Due date (optional)"
                  value={dueDate}
                  onChangeText={setDueDate}
                  mode="outlined"
                />
                <TextInput
                  label="Notes (optional)"
                  value={notes}
                  onChangeText={setNotes}
                  mode="outlined"
                  multiline
                  style={styles.input}
                />
                {error ? (
                  <Text style={styles.error}>{error}</Text>
                ) : null}
                <View style={styles.actionRow}>
                  <Button
                    mode="outlined"
                    onPress={() => {
                      setShowForm(false);
                      resetForm();
                    }}
                    disabled={saving}
                    style={styles.actionButton}
                  >
                    Cancel
                  </Button>
                  <Button
                    mode="contained"
                    onPress={saveLoan}
                    loading={saving}
                    disabled={saving}
                    style={styles.actionButton}
                  >
                    Save record
                  </Button>
                </View>
              </Card.Content>
            </Card>
          )}

          {repaymentLoan && (
            <Card style={styles.formCard}>
              <Card.Content>
                <Text variant="titleMedium">
                  {repaymentLoan.direction === "lent"
                    ? `Record repayment from ${repaymentLoan.person}`
                    : `Record payment to ${repaymentLoan.person}`}
                </Text>
                <TextInput
                  label="Repayment amount (UGX)"
                  value={repaymentAmount}
                  onChangeText={setRepaymentAmount}
                  keyboardType="decimal-pad"
                  mode="outlined"
                  style={styles.input}
                />
                {error ? (
                  <Text style={styles.error}>{error}</Text>
                ) : null}
                <View style={styles.actionRow}>
                  <Button
                    mode="outlined"
                    onPress={() => {
                      setRepaymentLoan(null);
                      setRepaymentAmount("");
                      setError("");
                    }}
                    disabled={saving}
                    style={styles.actionButton}
                  >
                    Cancel
                  </Button>
                  <Button
                    mode="contained"
                    onPress={saveRepayment}
                    loading={saving}
                    disabled={saving}
                    style={styles.actionButton}
                  >
                    Save repayment
                  </Button>
                </View>
              </Card.Content>
            </Card>
          )}

          <Text variant="titleLarge" style={styles.sectionTitle}>
            Your records
          </Text>
          {loans.length === 0 ? (
            <Card style={styles.emptyCard}>
              <Card.Content>
                <Text variant="titleMedium">No records yet</Text>
                <Text variant="bodyMedium" style={styles.intro}>
                  Add money you have lent or borrowed to track the balance.
                </Text>
              </Card.Content>
            </Card>
          ) : (
            loans.map((loan) => {
              const outstanding = Math.max(
                loan.principal - loan.amount_paid,
                0
              );
              const history = repaymentsForLoan(loan.id);
              const isSettled = outstanding === 0;
              return (
                <Card key={loan.id} style={styles.loanCard}>
                  <Card.Content>
                    <View style={styles.loanHeader}>
                      <View style={styles.personBlock}>
                        <Text variant="titleMedium" style={styles.person}>
                          {loan.person}
                        </Text>
                        <Text variant="bodySmall" style={styles.loanDate}>
                          {loan.direction === "lent" ? "Lent" : "Borrowed"}{" "}
                          {new Date(loan.date).toLocaleDateString()}
                        </Text>
                      </View>
                      <Chip
                        compact
                        icon={
                          loan.direction === "lent" ? "arrow-up" : "arrow-down"
                        }
                      >
                        {isSettled ? "Settled" : loan.direction}
                      </Chip>
                    </View>

                    <View style={styles.balanceRow}>
                      <View>
                        <Text variant="labelSmall">Original</Text>
                        <Text variant="bodyLarge">
                          {formatCurrency(loan.principal)}
                        </Text>
                      </View>
                      <View>
                        <Text variant="labelSmall">Paid</Text>
                        <Text variant="bodyLarge">
                          {formatCurrency(loan.amount_paid)}
                        </Text>
                      </View>
                      <View>
                        <Text variant="labelSmall">Outstanding</Text>
                        <Text variant="titleMedium" style={styles.outstanding}>
                          {formatCurrency(outstanding)}
                        </Text>
                      </View>
                    </View>

                    {loan.due_date && (
                      <Text variant="bodySmall" style={styles.loanDate}>
                        Due {new Date(loan.due_date).toLocaleDateString()}
                      </Text>
                    )}
                    {loan.notes ? (
                      <Text variant="bodySmall" style={styles.notes}>
                        {loan.notes}
                      </Text>
                    ) : null}

                    {history.length > 0 && (
                      <>
                        <Divider style={styles.divider} />
                        <Text variant="labelMedium">Recent repayments</Text>
                        {history.slice(0, 3).map((repayment) => (
                          <View key={repayment.id} style={styles.repaymentRow}>
                            <Text variant="bodySmall">
                              {new Date(repayment.date).toLocaleDateString()}
                            </Text>
                            <Text variant="bodySmall">
                              {formatCurrency(repayment.amount)}
                            </Text>
                          </View>
                        ))}
                      </>
                    )}
                    {!isSettled && (
                      <Button
                        mode="outlined"
                        icon="cash-plus"
                        onPress={() => {
                          setShowForm(false);
                          setError("");
                          setRepaymentAmount("");
                          setRepaymentLoan(loan);
                        }}
                        style={styles.repaymentButton}
                      >
                        Add repayment
                      </Button>
                    )}
                  </Card.Content>
                </Card>
              );
            })
          )}
        </ScrollView>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, paddingBottom: 32 },
  loading: { flex: 1, alignItems: "center", justifyContent: "center" },
  loadingText: { marginTop: 12, opacity: 0.7 },
  intro: { opacity: 0.7, lineHeight: 20, marginBottom: 16 },
  summaryRow: { flexDirection: "row", gap: 12 },
  summaryCard: { flex: 1, borderRadius: 16 },
  lentCard: { backgroundColor: "#e8f5e9" },
  borrowedCard: { backgroundColor: "#fff3e0" },
  summaryAmount: { fontWeight: "700", marginTop: 8 },
  addButton: { marginTop: 16, marginBottom: 8 },
  formCard: { marginTop: 12, borderRadius: 16 },
  formTitle: { marginBottom: 12, fontWeight: "700" },
  input: { marginTop: 12 },
  actionRow: { flexDirection: "row", gap: 8, marginTop: 16 },
  actionButton: { flex: 1 },
  error: { color: "#b3261e", marginTop: 12 },
  sectionTitle: { marginTop: 24, marginBottom: 12, fontWeight: "700" },
  emptyCard: { borderRadius: 16 },
  loanCard: { borderRadius: 16, marginBottom: 12 },
  loanHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 8,
  },
  personBlock: { flex: 1 },
  person: { fontWeight: "700" },
  loanDate: { opacity: 0.65, marginTop: 3 },
  balanceRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 16,
  },
  outstanding: { fontWeight: "700" },
  notes: { opacity: 0.7, marginTop: 8 },
  divider: { marginVertical: 12 },
  repaymentRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 6,
  },
  repaymentButton: { alignSelf: "flex-start", marginTop: 12 },
});

export default MoneyLoansScreen;
