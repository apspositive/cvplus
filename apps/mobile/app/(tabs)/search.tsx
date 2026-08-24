import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { HrCandidateItem } from "@cvgood/shared";
import { formatSalary } from "@cvgood/shared";
import * as api from "../../lib/api";
import { Button, Card, EmptyState, Spinner } from "../../lib/ui";
import { colors, spacing } from "../../lib/theme";

/** HR search: published CVs with filters, shortlist toggle, open candidate. */
export default function SearchScreen() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [skills, setSkills] = useState("");
  const [location, setLocation] = useState("");
  const [items, setItems] = useState<HrCandidateItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  const search = async () => {
    setLoading(true);
    try {
      const result = await api.searchCandidates({
        q: q || undefined,
        skills: skills || undefined,
        location: location || undefined,
        pageSize: 50,
      });
      setItems(result.items);
      setSearched(true);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  };

  const toggleSave = async (item: HrCandidateItem) => {
    if (item.savedByMe) await api.unsaveCandidate(item.projectId);
    else await api.saveCandidate(item.projectId);
    setItems((prev) => prev.map((i) => (i.projectId === item.projectId ? { ...i, savedByMe: !item.savedByMe } : i)));
  };

  return (
    <View style={styles.page}>
      <Text style={styles.title}>Candidate search</Text>
      <Text style={styles.subtitle}>Only published CVs are searchable.</Text>

      <View style={styles.filters}>
        <TextInput style={styles.input} placeholder="Search name, skills, content…" placeholderTextColor={colors.muted} value={q} onChangeText={setQ} />
        <TextInput style={styles.input} placeholder="Skills (comma)" placeholderTextColor={colors.muted} value={skills} onChangeText={setSkills} />
        <TextInput style={styles.input} placeholder="Location" placeholderTextColor={colors.muted} value={location} onChangeText={setLocation} />
        <Button title={loading ? "Searching…" : "Search"} variant="primary" onPress={() => void search()} disabled={loading} />
      </View>

      {loading ? (
        <Spinner />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(i) => i.projectId}
          ListEmptyComponent={<EmptyState text={searched ? "No published candidates match." : "Search to find candidates."} />}
          renderItem={({ item }) => (
            <Card>
              <Pressable onPress={() => router.push(`/hr/${item.projectId}`)}>
                <View style={styles.row}>
                  <Text style={styles.name}>{item.ownerName}</Text>
                  {item.savedByMe && <Text style={styles.saved}>★ saved</Text>}
                </View>
                {item.headline ? <Text style={styles.headline}>{item.headline}</Text> : null}
                <Text style={styles.meta}>
                  {item.location || "—"} · {item.format} · {item.words} words
                </Text>
                {item.salary || item.costRating ? (
                  <Text style={styles.cost}>
                    {item.salary ? `${formatSalary(item.salary)} · ` : ""}cost {item.costRating?.level ?? "?"}/5
                  </Text>
                ) : null}
                {item.skills.length > 0 && <Text style={styles.skills}>{item.skills.slice(0, 6).join(" · ")}</Text>}
              </Pressable>
              <View style={styles.actions}>
                <Button title={item.savedByMe ? "Unsave" : "★ Save"} onPress={() => void toggleSave(item)} />
                <Button title="Open" variant="primary" onPress={() => router.push(`/hr/${item.projectId}`)} />
              </View>
            </Card>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg, padding: spacing.l },
  title: { color: colors.text, fontSize: 22, fontWeight: "800" },
  subtitle: { color: colors.muted, fontSize: 12, marginBottom: spacing.m },
  filters: { gap: spacing.s, marginBottom: spacing.m },
  input: {
    backgroundColor: colors.panel,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: spacing.m,
    paddingVertical: spacing.s,
    color: colors.text,
  },
  row: { flexDirection: "row", gap: spacing.s, alignItems: "center" },
  name: { color: colors.text, fontSize: 16, fontWeight: "700" },
  saved: { color: "#e0b450", fontSize: 12 },
  headline: { color: colors.muted, fontSize: 13, marginTop: spacing.xs },
  meta: { color: colors.muted, fontSize: 12, marginTop: spacing.xs },
  cost: { color: colors.accent, fontSize: 12, fontWeight: "600", marginTop: spacing.xs },
  skills: { color: colors.accent, fontSize: 12, marginTop: spacing.xs },
  actions: { flexDirection: "row", gap: spacing.s, marginTop: spacing.m },
});
