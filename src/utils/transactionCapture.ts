import { ExpenseType } from "../types/finance";

export interface ParsedTransactionMessage {
  amount: number | null;
  type: "income" | "expense" | null;
  description: string;
}

export interface ParsedReceipt {
  amount: number | null;
  date: string | null;
  merchant: string;
}

const CURRENCY_AMOUNT =
  /(?:UGX|USh|KSh|KES|TZS|RWF|USD)\s*([\d,]+(?:\.\d{1,2})?)/i;
const GENERIC_AMOUNT =
  /(?:amount|total|paid|received|sent|withdrawn|credited|debited)\s*(?:is|of|:|-)?\s*(?:UGX|USh|KSh|KES|TZS|RWF|USD)?\s*([\d,]+(?:\.\d{1,2})?)/i;

const toAmount = (value: string | undefined): number | null => {
  if (!value) return null;
  const amount = Number(value.replace(/,/g, ""));
  return Number.isFinite(amount) && amount > 0 ? amount : null;
};

const getAmount = (text: string): number | null => {
  const currencyMatch = text.match(CURRENCY_AMOUNT);
  if (currencyMatch) return toAmount(currencyMatch[1]);
  return toAmount(text.match(GENERIC_AMOUNT)?.[1]);
};

export const parseTransactionMessage = (
  text: string
): ParsedTransactionMessage => {
  const normalized = text.toLowerCase();
  const isIncome =
    /\b(received|credited|deposit(?:ed)?|cash[- ]?in|payment received)\b/.test(
      normalized
    );
  const isExpense =
    /\b(sent|paid|withdrawn|debited|purchase|spent|cash[- ]?out|payment to)\b/.test(
      normalized
    );
  const counterparty = text.match(/\b(?:to|from)\s+([A-Za-z][A-Za-z .'-]{1,59})/i);

  return {
    amount: getAmount(text),
    type: isIncome === isExpense ? null : isIncome ? "income" : "expense",
    description:
      counterparty?.[1]?.replace(/\s+/g, " ").trim().replace(/[.,;:]+$/, "") ||
      "",
  };
};

export const parseReceiptText = (text: string): ParsedReceipt => {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const totalLinePatterns = [
    /\b(grand total|amount due|total payable|total paid)\b/i,
    /\btotal\b/i,
  ];
  const amount =
    totalLinePatterns
      .flatMap((pattern) => lines.filter((line) => pattern.test(line)))
      .map(getAmount)
      .find((value) => value !== null) ?? getAmount(text);
  const dateMatch = text.match(
    /\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b|\b(\d{1,2})[-/](\d{1,2})[-/](20\d{2})\b/
  );
  let date: string | null = null;

  if (dateMatch) {
    const [, yearFirst, monthFirst, dayFirst, dayLast, monthLast, yearLast] =
      dateMatch;
    date = yearFirst
      ? `${yearFirst}-${monthFirst!.padStart(2, "0")}-${dayFirst!.padStart(
          2,
          "0"
        )}`
      : `${yearLast}-${monthLast!.padStart(2, "0")}-${dayLast!.padStart(
          2,
          "0"
        )}`;
  }

  const merchant =
    lines.find(
      (line) =>
        !/\b(receipt|invoice|tax|vat|tel|phone|date|time)\b/i.test(line) &&
        !CURRENCY_AMOUNT.test(line)
    ) || "";

  return {
    amount,
    date,
    merchant: merchant.slice(0, 100),
  };
};

export const getCategoriesForTransactionType = (
  type: ExpenseType,
  categories: {
    expense: string[];
    income: string[];
    saving: string[];
    investment: string[];
  }
): string[] => {
  switch (type) {
    case "expense":
      return categories.expense;
    case "income":
      return categories.income;
    case "saving":
    case "saving_withdrawal":
      return categories.saving;
    case "investment":
      return categories.investment;
  }
};
