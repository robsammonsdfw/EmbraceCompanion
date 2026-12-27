// ============================================================================
// Learn: articles reviewed by our sleep physician and dentist, from the main
// app (GET /sleep/snoring/articles). Images are in the main app's public folder;
// one that isn't there yet simply isn't shown.
// ============================================================================

import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { mainApi } from '@/shell/api';
import { font, radius, themed, useTheme } from '@/shell/theme';
import { Body, Button, Card, Ionicons, Label, Screen, Title } from '@/shell/ui';

export type Block = { t: 'p'; text: string } | { t: 'h'; text: string } | { t: 'tip'; text: string } | { t: 'list'; items: string[] } | { t: 'img'; url: string; alt: string };
export type Article = { id: string; category: string; categoryLabel: string; title: string; summary: string; minutes: number; featured: boolean; image: { url: string; alt: string }; blocks: Block[]; reviewed: boolean };
type Data = { categories: Record<string, string>; articles: Article[]; reviewedBy: string };

let cache: Data | null = null;
const load = async (): Promise<Data> => { cache = await mainApi<Data>('/sleep/snoring/articles'); return cache; };

const useArticles = () => {
  const [data, setData] = useState<Data | null>(cache);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void load().then(setData).catch((e) => setError((e as Error).message || 'Couldn’t load the articles. Check your signal.')); }, []);
  return { data, error };
};

const useStyles = themed((t) => StyleSheet.create({
  featured: { width: 290, borderRadius: radius.card, backgroundColor: t.card, overflow: 'hidden', ...t.raised },
  featuredImg: { width: '100%', height: 160, backgroundColor: t.sunken },
  featuredBody: { padding: 14, gap: 4 },
  cat: { fontSize: 12, fontWeight: '800', letterSpacing: 1.2, color: t.accent, textTransform: 'uppercase' },
  title: { fontFamily: font.title, fontSize: 18, lineHeight: 22, color: t.text },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  thumb: { width: 84, height: 64, borderRadius: 12, backgroundColor: t.sunken },
  rowText: { flex: 1, gap: 2 },
  hero: { width: '100%', aspectRatio: 16 / 9, borderRadius: radius.card, backgroundColor: t.sunken },
  h: { fontFamily: font.title, fontSize: 20, color: t.text, marginTop: 6 },
  p: { fontSize: 16, lineHeight: 24, color: t.text },
  li: { flexDirection: 'row', gap: 8 },
  dot: { color: t.accent, fontSize: 16, lineHeight: 24 },
  tip: { flexDirection: 'row', gap: 10, padding: 14, borderRadius: radius.tile, backgroundColor: t.accentSoft },
}));

/** A picture that hides itself if the file isn't uploaded yet. */
function Picture({ url, alt, style }: { url: string; alt: string; style: object }) {
  const [ok, setOk] = useState(true);
  if (!ok) return null;
  return <Image source={{ uri: url }} style={style} accessibilityLabel={alt} resizeMode="cover" onError={() => setOk(false)} />;
}

export function LearnTab() {
  const s = useStyles();
  const t = useTheme();
  const { data, error } = useArticles();
  if (error) return <Card><Body muted>{error}</Body></Card>;
  if (!data) return <Card><Body muted>Loading…</Body></Card>;
  if (!data.articles.length) return <Card><Title>Coming soon</Title><Body muted>Our sleep physician is reviewing these articles. They’ll appear here once approved.</Body></Card>;
  const open = (a: Article) => router.push({ pathname: '/snoring/article', params: { id: a.id } });
  const featured = data.articles.filter((a) => a.featured);
  return (
    <>
      {featured.length > 0 && (
        <>
          <Label>Featured</Label>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingRight: 16 }}>
            {featured.map((a) => (
              <Pressable key={a.id} style={s.featured} accessibilityRole="button" accessibilityLabel={a.title} onPress={() => open(a)}>
                <Picture url={a.image.url} alt={a.image.alt} style={s.featuredImg} />
                <View style={s.featuredBody}><Text style={s.cat}>{a.categoryLabel}</Text><Text style={s.title}>{a.title}</Text></View>
              </Pressable>
            ))}
          </ScrollView>
        </>
      )}
      {Object.entries(data.categories).map(([key, label]) => {
        const list = data.articles.filter((a) => a.category === key);
        if (!list.length) return null;
        return (
          <Card key={key} style={{ paddingVertical: 6 }}>
            <Label>{label}</Label>
            {list.map((a) => (
              <Pressable key={a.id} style={s.row} accessibilityRole="button" accessibilityLabel={a.title} onPress={() => open(a)}>
                <Picture url={a.image.url} alt={a.image.alt} style={s.thumb} />
                <View style={s.rowText}><Text style={s.title}>{a.title}</Text><Body muted>{a.summary}</Body></View>
                <Ionicons name="chevron-forward" size={20} color={t.faint} />
              </Pressable>
            ))}
          </Card>
        );
      })}
      <Body muted style={{ textAlign: 'center', fontSize: 12 }}>{data.reviewedBy} General information, not medical advice for you.</Body>
    </>
  );
}

export function ArticleScreen() {
  const s = useStyles();
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { data, error } = useArticles();
  const a = data?.articles.find((x) => x.id === id);
  if (error) return <Screen><Card><Body muted>{error}</Body></Card></Screen>;
  if (!data) return <Screen><Body muted>Loading…</Body></Screen>;
  if (!a) return <Screen><Card><Body>That article isn’t available.</Body><Button title="Back" onPress={() => router.back()} /></Card></Screen>;
  return (
    <Screen>
      <Picture url={a.image.url} alt={a.image.alt} style={s.hero} />
      <Text style={s.cat}>{a.categoryLabel} · {a.minutes} min read</Text>
      <Title style={{ fontSize: 26, lineHeight: 30 }}>{a.title}</Title>
      <Body muted>{a.summary}</Body>
      {a.blocks.map((b, i) => {
        if (b.t === 'h') return <Text key={i} style={s.h}>{b.text}</Text>;
        if (b.t === 'p') return <Text key={i} style={s.p}>{b.text}</Text>;
        if (b.t === 'tip') return <View key={i} style={s.tip}><Ionicons name="bulb-outline" size={20} color={t.accent} /><Text style={[s.p, { flex: 1 }]}>{b.text}</Text></View>;
        if (b.t === 'list') return <View key={i} style={{ gap: 6 }}>{b.items.map((x, j) => <View key={j} style={s.li}><Text style={s.dot}>•</Text><Text style={[s.p, { flex: 1 }]}>{x}</Text></View>)}</View>;
        return <Picture key={i} url={b.url} alt={b.alt} style={s.hero} />;
      })}
      <Body muted style={{ fontSize: 12 }}>{a.reviewed ? data.reviewedBy : 'Awaiting review by our sleep physician.'} General information, not medical advice for you. If you’re worried about your sleep or breathing, talk to a clinician.</Body>
    </Screen>
  );
}

/**
 * Tip of the day on the Record tab: one approved article a day, in turn.
 * Shows nothing until the articles load, or if none are approved yet.
 */
export function TipOfTheDay() {
  const s = useStyles();
  const t = useTheme();
  const { data } = useArticles();
  const [day] = useState(() => Math.floor((Date.now() - new Date().getTimezoneOffset() * 60_000) / 86_400_000));
  const list = (data?.articles ?? []).filter((a) => a.reviewed);
  if (!list.length) return null;
  const a = list[day % list.length];
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Tip of the day: ${a.title}`} style={s.tip}
      onPress={() => router.push({ pathname: '/snoring/article', params: { id: a.id } })}>
      <Ionicons name="bulb-outline" size={22} color={t.accent} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={s.cat}>Tip of the day</Text>
        <Text style={s.title}>{a.title}</Text>
        <Text style={[s.p, { color: t.dim, fontSize: 14, lineHeight: 20 }]} numberOfLines={2}>{a.summary}</Text>
      </View>
      <Ionicons name="chevron-forward" size={20} color={t.faint} />
    </Pressable>
  );
}
