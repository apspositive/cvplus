import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { View, ActivityIndicator } from "react-native";
import { SessionProvider, useSession } from "../lib/session";
import { colors } from "../lib/theme";

/** Auth gate: only the /login route is reachable while signed out. */
function AuthGate({ children }: { children: React.ReactNode }) {
  const { status } = useSession();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (status === "loading") return;
    const onLoginRoute = segments[0] === "login";
    if (status === "guest" && !onLoginRoute) router.replace("/login");
    if (status === "authed" && onLoginRoute) router.replace("/(tabs)");
  }, [status, segments, router]);

  if (status === "loading") {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.bg }}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }
  return <>{children}</>;
}

export default function RootLayout() {
  return (
    <SessionProvider>
      <StatusBar style="light" />
      <AuthGate>
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: colors.panel },
            headerTintColor: colors.text,
            contentStyle: { backgroundColor: colors.bg },
          }}
        >
          <Stack.Screen name="login" options={{ headerShown: false }} />
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="project/[id]/index" options={{ title: "Project" }} />
          <Stack.Screen name="project/[id]/editor" options={{ title: "Editor" }} />
          <Stack.Screen name="project/[id]/sections" options={{ title: "Sections" }} />
          <Stack.Screen name="project/[id]/history" options={{ title: "Version history" }} />
          <Stack.Screen name="hr/[projectId]" options={{ title: "Candidate" }} />
          <Stack.Screen name="conversation/[id]" options={{ title: "Conversation" }} />
        </Stack>
      </AuthGate>
    </SessionProvider>
  );
}
