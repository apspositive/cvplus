import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSession } from "../lib/session";
import { Button, Field } from "../lib/ui";
import { colors, spacing } from "../lib/theme";

export default function LoginScreen() {
  const { login, register } = useSession();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError("");
    if (mode === "register" && password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    setBusy(true);
    const ok = mode === "login" ? await login(email, password) : await register(email, password, name);
    setBusy(false);
    if (!ok) setError("Could not sign in — check your credentials and that the API URL is reachable.");
  };

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <Text style={styles.title}>CV Plus</Text>
          <Text style={styles.subtitle}>
            {mode === "login" ? "Sign in to your document workspace." : "Create an account."}
          </Text>

          <View style={styles.tabs}>
            <Button title="Sign in" variant={mode === "login" ? "primary" : "default"} onPress={() => setMode("login")} style={styles.tab} />
            <Button title="Register" variant={mode === "register" ? "primary" : "default"} onPress={() => setMode("register")} style={styles.tab} />
          </View>

          {mode === "register" && <Field label="Name" value={name} onChangeText={setName} placeholder="Your name" />}
          <Field label="Email" value={email} onChangeText={setEmail} placeholder="you@example.com" autoCapitalize="none" keyboardType="email-address" />
          <Field label="Password" value={password} onChangeText={setPassword} placeholder={mode === "register" ? "At least 8 characters" : "••••••••"} secureTextEntry />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Button title={busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"} variant="primary" onPress={submit} disabled={busy || !email || !password} />
          <Text style={styles.hint}>
            API URL: configure it in Settings after signing in, or set it on the login screen of an emulator pointing at your machine.
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  wrap: { flexGrow: 1, justifyContent: "center", padding: spacing.xl },
  card: { backgroundColor: colors.panel, borderColor: colors.border, borderWidth: 1, borderRadius: 12, padding: spacing.xl, gap: spacing.m },
  title: { color: colors.accent, fontSize: 26, fontWeight: "800" },
  subtitle: { color: colors.muted, fontSize: 13 },
  tabs: { flexDirection: "row", gap: spacing.s },
  tab: { flex: 1 },
  error: { color: colors.danger, fontSize: 13 },
  hint: { color: colors.muted, fontSize: 11, lineHeight: 16 },
});
