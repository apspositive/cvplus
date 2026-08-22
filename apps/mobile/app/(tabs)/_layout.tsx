import { Tabs } from "expo-router";
import { Text } from "react-native";
import { useSession } from "../../lib/session";
import { colors } from "../../lib/theme";

function TabIcon({ label, focused }: { label: string; focused: boolean }) {
  return <Text style={{ color: focused ? colors.accent : colors.muted, fontSize: 18, fontWeight: "700" }}>{label}</Text>;
}

export default function TabsLayout() {
  const { user } = useSession();
  const isHr = user?.role === "hr" || user?.role === "admin";

  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.panel },
        headerTintColor: colors.text,
        tabBarStyle: { backgroundColor: colors.panel, borderTopColor: colors.border },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.muted,
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Catalogue", tabBarIcon: ({ focused }) => <TabIcon label="📁" focused={focused} /> }} />
      {isHr && (
        <Tabs.Screen name="search" options={{ title: "Search", tabBarIcon: ({ focused }) => <TabIcon label="🔍" focused={focused} /> }} />
      )}
      <Tabs.Screen name="messages" options={{ title: "Messages", tabBarIcon: ({ focused }) => <TabIcon label="✉" focused={focused} /> }} />
      <Tabs.Screen name="settings" options={{ title: "Settings", tabBarIcon: ({ focused }) => <TabIcon label="⚙" focused={focused} /> }} />
    </Tabs>
  );
}
