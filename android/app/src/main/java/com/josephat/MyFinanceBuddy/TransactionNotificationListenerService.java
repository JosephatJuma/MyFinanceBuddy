package com.josephat.MyFinanceBuddy;

import android.app.Notification;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.provider.Telephony;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.text.TextUtils;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class TransactionNotificationListenerService extends NotificationListenerService {
  private static final String TAG = "TransactionCapture";
  private static final Pattern ACTION_AMOUNT = Pattern.compile(
      "\\b(?:paid|received|sent|withdrawn|credited|debited|deposit(?:ed)?|cash[- ]?in|cash[- ]?out|purchase|spent|payment received|payment (?:to|of))\\b\\s*(?:amount\\s*)?(?:is|of|:|-)?\\s*(?:UGX|USh|KSh|KES|TZS|RWF|USD)?\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)",
      Pattern.CASE_INSENSITIVE);
  private static final Pattern LABELED_AMOUNT = Pattern.compile(
      "\\b(?:amount|total)\\s*(?:is|of|:|-)?\\s*(?:UGX|USh|KSh|KES|TZS|RWF|USD)?\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)",
      Pattern.CASE_INSENSITIVE);
  private static final Pattern CURRENCY_AMOUNT = Pattern.compile(
      "(?:UGX|USh|KSh|KES|TZS|RWF|USD)\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)",
      Pattern.CASE_INSENSITIVE);
  private static final Pattern INCOME_WORDS = Pattern.compile(
      "\\b(received|credited|deposit(?:ed)?|cash[- ]?in|payment received)\\b",
      Pattern.CASE_INSENSITIVE);
  private static final Pattern EXPENSE_WORDS = Pattern.compile(
      "\\b(sent|paid|withdrawn|debited|purchase|spent|cash[- ]?out|payment (?:to|of))\\b",
      Pattern.CASE_INSENSITIVE);
  private static final Pattern COUNTERPARTY = Pattern.compile(
      "\\b(?:to|from)\\s+([A-Za-z][A-Za-z .'-]{1,59})",
      Pattern.CASE_INSENSITIVE);
  private static final Pattern COUNTERPARTY_TAIL = Pattern.compile(
      "\\s+(?:on|at|ref|reference|txn|transaction|balance)\\b.*$",
      Pattern.CASE_INSENSITIVE);
  private static final Pattern TRANSACTION_REFERENCE = Pattern.compile(
      "\\b(?:reference|ref|transaction id|txn id)\\s*[:#-]?\\s*([A-Z0-9-]{4,40})\\b",
      Pattern.CASE_INSENSITIVE);

  @Override
  public void onNotificationPosted(StatusBarNotification notification) {
    String packageName = notification.getPackageName();
    if (!isAllowedSource(packageName)) {
      return;
    }

    String userId = getSharedPreferences(
        TransactionNotificationModule.PREFERENCES, Context.MODE_PRIVATE)
        .getString(TransactionNotificationModule.KEY_ACTIVE_USER, "");
    if (TextUtils.isEmpty(userId)) {
      return;
    }

    String text = getNotificationText(notification.getNotification().extras);
    ParsedCapture parsed = parse(text);
    if (parsed == null) {
      return;
    }

    Matcher referenceMatcher = TRANSACTION_REFERENCE.matcher(text);
    String transactionReference = referenceMatcher.find()
        ? referenceMatcher.group(1)
        : Long.toString(notification.getPostTime() / 60_000L);
    String captureKey = hash(
        packageName + "|" + notification.getKey() + "|" + transactionReference
            + "|" + parsed.type + "|" + parsed.amount);
    SimpleDateFormat dateFormat =
        new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.US);

    try {
      JSONObject candidate = new JSONObject();
      candidate.put("id", captureKey);
      candidate.put("userId", userId);
      candidate.put("type", parsed.type);
      candidate.put("amount", parsed.amount);
      candidate.put("category", parsed.type.equals("income") ? "Other Income" : "Miscellaneous");
      candidate.put("description", parsed.description);
      candidate.put("date", dateFormat.format(new Date(notification.getPostTime())));
      TransactionNotificationModule.enqueueTransaction(this, candidate);
    } catch (JSONException error) {
      Log.e(TAG, "Could not queue a parsed transaction notification.", error);
    }
  }

  private boolean isAllowedSource(String packageName) {
    String normalizedPackage = packageName.toLowerCase(Locale.ROOT);
    String defaultSmsPackage = Telephony.Sms.getDefaultSmsPackage(this);
    if (packageName.equals(defaultSmsPackage)) {
      return true;
    }
    if (normalizedPackage.contains("momo") || normalizedPackage.contains("mobilemoney")) {
      return true;
    }

    try {
      ApplicationInfo applicationInfo = getPackageManager().getApplicationInfo(packageName, 0);
      CharSequence label = getPackageManager().getApplicationLabel(applicationInfo);
      return label != null && label.toString().toLowerCase(Locale.ROOT).contains("momo");
    } catch (PackageManager.NameNotFoundException error) {
      return false;
    }
  }

  private String getNotificationText(Bundle extras) {
    if (extras == null) {
      return "";
    }
    StringBuilder text = new StringBuilder();
    appendText(text, extras.getCharSequence(Notification.EXTRA_TITLE));
    appendText(text, extras.getCharSequence(Notification.EXTRA_TEXT));
    appendText(text, extras.getCharSequence(Notification.EXTRA_BIG_TEXT));
    CharSequence[] lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
    if (lines != null) {
      for (CharSequence line : lines) {
        appendText(text, line);
      }
    }
    return text.toString();
  }

  private void appendText(StringBuilder text, CharSequence value) {
    if (value == null || TextUtils.isEmpty(value)) {
      return;
    }
    if (text.length() > 0) {
      text.append(' ');
    }
    text.append(value);
  }

  private ParsedCapture parse(String text) {
    if (TextUtils.isEmpty(text)) {
      return null;
    }
    boolean isIncome = INCOME_WORDS.matcher(text).find();
    boolean isExpense = EXPENSE_WORDS.matcher(text).find();
    if (isIncome == isExpense) {
      return null;
    }

    Matcher amountMatcher = ACTION_AMOUNT.matcher(text);
    String amountText = amountMatcher.find() ? amountMatcher.group(1) : null;
    if (amountText == null) {
      amountMatcher = LABELED_AMOUNT.matcher(text);
      amountText = amountMatcher.find() ? amountMatcher.group(1) : null;
    }
    if (amountText == null) {
      amountMatcher = CURRENCY_AMOUNT.matcher(text);
      if (!amountMatcher.find()) {
        return null;
      }
      amountText = amountMatcher.group(1);
      if (amountMatcher.find()) {
        return null;
      }
    }

    double amount;
    try {
      amount = Double.parseDouble(amountText.replace(",", ""));
    } catch (NumberFormatException error) {
      return null;
    }
    if (!Double.isFinite(amount) || amount <= 0) {
      return null;
    }

    String description = isIncome
        ? "Mobile money receipt"
        : "Mobile money transaction";
    Matcher counterparty = COUNTERPARTY.matcher(text);
    if (counterparty.find()) {
      String name = COUNTERPARTY_TAIL.matcher(counterparty.group(1).trim())
          .replaceFirst("")
          .trim();
      if (!name.isEmpty()) {
        description = name;
      }
    }

    return new ParsedCapture(isIncome ? "income" : "expense", amount, description);
  }

  private String hash(String value) {
    try {
      byte[] digest = MessageDigest.getInstance("SHA-256")
          .digest(value.getBytes(StandardCharsets.UTF_8));
      StringBuilder result = new StringBuilder(digest.length * 2);
      for (byte item : digest) {
        result.append(String.format(Locale.US, "%02x", item & 0xff));
      }
      return result.toString();
    } catch (NoSuchAlgorithmException error) {
      throw new IllegalStateException("SHA-256 is unavailable.", error);
    }
  }

  private static final class ParsedCapture {
    final String type;
    final double amount;
    final String description;

    ParsedCapture(String type, double amount, String description) {
      this.type = type;
      this.amount = amount;
      this.description = description;
    }
  }
}
