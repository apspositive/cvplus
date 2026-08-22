import { useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type ViewStyle,
} from "react-native";
import { colors, spacing } from "./theme";

/* ------------------------------- Button ------------------------------ */

export function Button({
  title,
  onPress,
  variant = "default",
  disabled,
  style,
}: {
  title: string;
  onPress: () => void;
  variant?: "default" | "primary" | "danger";
  disabled?: boolean;
  style?: ViewStyle;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        variant === "primary" && styles.buttonPrimary,
        variant === "danger" && styles.buttonDanger,
        (pressed || disabled) && styles.buttonDim,
        style,
      ]}
    >
      <Text style={[styles.buttonText, variant === "primary" && styles.buttonTextPrimary]}>{title}</Text>
    </Pressable>
  );
}

/* -------------------------------- Card ------------------------------- */

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

/* -------------------------------- Field ------------------------------ */

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={styles.fieldWrap}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.muted}
        style={styles.input}
        {...props}
      />
    </View>
  );
}

/* ------------------------------ EmptyState --------------------------- */

export function EmptyState({ text }: { text: string }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyText}>{text}</Text>
    </View>
  );
}

/* ------------------------------- Spinner ----------------------------- */

export function Spinner() {
  return (
    <View style={styles.empty}>
      <ActivityIndicator color={colors.accent} />
    </View>
  );
}

/* ----------------------------- ConfirmModal -------------------------- */

export function ConfirmModal({
  title,
  message,
  confirmLabel = "OK",
  danger,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onCancel}>
      <View style={styles.overlay}>
        <View style={styles.dialog}>
          <Text style={styles.dialogTitle}>{title}</Text>
          <Text style={styles.dialogMessage}>{message}</Text>
          <View style={styles.dialogActions}>
            <Button title="Cancel" onPress={onCancel} style={{ flex: 1 }} />
            <Button title={confirmLabel} variant={danger ? "danger" : "primary"} onPress={onConfirm} style={{ flex: 1 }} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

/* ------------------------------ PromptModal -------------------------- */

/** Small text-input dialog — the cross-platform replacement for window.prompt. */
export function PromptModal({
  title,
  initial = "",
  placeholder,
  onSubmit,
  onCancel,
}: {
  title: string;
  initial?: string;
  placeholder?: string;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onCancel}>
      <View style={styles.overlay}>
        <View style={styles.dialog}>
          <Text style={styles.dialogTitle}>{title}</Text>
          <TextInput
            autoFocus
            value={value}
            placeholder={placeholder}
            placeholderTextColor={colors.muted}
            onChangeText={setValue}
            style={styles.input}
          />
          <View style={styles.dialogActions}>
            <Button title="Cancel" onPress={onCancel} style={{ flex: 1 }} />
            <Button
              title="OK"
              variant="primary"
              onPress={() => value.trim() && onSubmit(value.trim())}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

/* -------------------------------- styles ----------------------------- */

const styles = StyleSheet.create({
  button: {
    backgroundColor: colors.raised,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: spacing.s + 2,
    paddingHorizontal: spacing.l,
    alignItems: "center",
  },
  buttonPrimary: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  buttonDanger: {
    backgroundColor: colors.danger,
    borderColor: colors.danger,
  },
  buttonDim: { opacity: 0.55 },
  buttonText: { color: colors.text, fontWeight: "600", fontSize: 14 },
  buttonTextPrimary: { color: "#fff" },
  card: {
    backgroundColor: colors.panel,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    padding: spacing.l,
    marginBottom: spacing.m,
  },
  fieldWrap: { marginBottom: spacing.m },
  fieldLabel: { color: colors.muted, fontSize: 12, marginBottom: spacing.xs },
  input: {
    backgroundColor: colors.panel,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: spacing.m,
    paddingVertical: spacing.s + 2,
    color: colors.text,
    fontSize: 14,
  },
  empty: { alignItems: "center", padding: spacing.xl },
  emptyText: { color: colors.muted, textAlign: "center" },
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    justifyContent: "center",
    padding: spacing.xl,
  },
  dialog: {
    backgroundColor: colors.raised,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: spacing.l,
    gap: spacing.m,
  },
  dialogTitle: { color: colors.text, fontWeight: "700", fontSize: 16 },
  dialogMessage: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  dialogActions: { flexDirection: "row", gap: spacing.m },
});
