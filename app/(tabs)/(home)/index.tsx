import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  Animated,
  Pressable,
  ActivityIndicator,
  StyleSheet,
  Platform,
  Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import {
  prepareMelodyNotes,
  playMelodySequence,
  cleanupNoteFiles,
  getAudioContext,
  PreparedNote,
  PlaybackController,
  MelodyNote,
} from '@/utils/toneEngine';
import { getCachedMelody, setCachedMelody, clearMelodyCache } from '@/utils/melodyCache';

// ─── Colors ──────────────────────────────────────────────────────────────────
const C = {
  bg: '#0A0A14',
  surface: '#12121F',
  surfaceAlt: '#1A1A2E',
  border: 'rgba(201,168,76,0.18)',
  borderActive: '#C9A84C',
  gold: '#C9A84C',
  goldBright: '#E8C96A',
  goldGlow: 'rgba(255,215,0,0.22)',
  goldGlowStrong: 'rgba(255,215,0,0.45)',
  text: '#F5F0E8',
  textSub: '#8A8070',
  textMuted: '#4A4438',
  danger: '#E05252',
  playing: '#FFD700',
};

// ─── Constants ────────────────────────────────────────────────────────────────
const TOTAL_DURATION_MS = 71000;
const TOTAL_SECONDS = 71;

// ─── Frequency data ───────────────────────────────────────────────────────────
interface FrequencyOption {
  hz: number;
  label: string;
  name: string;
}

const FREQUENCIES: FrequencyOption[] = [
  { hz: 396, label: '396 Hz', name: 'Liberation' },
  { hz: 417, label: '417 Hz', name: 'Change' },
  { hz: 528, label: '528 Hz', name: 'Miracle' },
  { hz: 639, label: '639 Hz', name: 'Connection' },
  { hz: 741, label: '741 Hz', name: 'Expression' },
  { hz: 852, label: '852 Hz', name: 'Awakening' },
  { hz: 963, label: '963 Hz', name: 'Divine' },
];

const API_BASE = 'https://z4v56rsxaac455ewv3xzyr2xgv7ddbaq.app.specular.dev';

// ─── Helpers ──────────────────────────────────────────────────────────────────
function enforceExactDuration(notes: MelodyNote[], targetMs: number): MelodyNote[] {
  const totalMs = notes.reduce((sum, n) => sum + n.duration_ms, 0);
  if (totalMs >= targetMs) return notes;

  // Loop cyclically until we reach or exceed targetMs
  const looped: MelodyNote[] = [];
  let accumulated = 0;
  let i = 0;
  while (accumulated < targetMs) {
    const note = notes[i % notes.length];
    const remaining = targetMs - accumulated;
    if (note.duration_ms <= remaining) {
      looped.push({ ...note });
      accumulated += note.duration_ms;
    } else {
      looped.push({ ...note, duration_ms: remaining });
      accumulated = targetMs;
    }
    i++;
  }
  return looped;
}

function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  const sStr = s < 10 ? `0${s}` : `${s}`;
  return `${m}:${sStr}`;
}

// ─── Animated Pressable ───────────────────────────────────────────────────────
function AnimatedPressable({
  onPress,
  style,
  children,
  disabled,
  scaleValue = 0.96,
}: {
  onPress?: () => void;
  style?: object | object[];
  children: React.ReactNode;
  disabled?: boolean;
  scaleValue?: number;
}) {
  const scale = useRef(new Animated.Value(1)).current;

  const animIn = useCallback(() => {
    Animated.spring(scale, { toValue: scaleValue, useNativeDriver: true, speed: 50, bounciness: 4 }).start();
  }, [scale, scaleValue]);

  const animOut = useCallback(() => {
    Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 50, bounciness: 4 }).start();
  }, [scale]);

  return (
    <Animated.View style={[{ transform: [{ scale }] }, disabled && { opacity: 0.5 }]}>
      <Pressable
        onPressIn={animIn}
        onPressOut={animOut}
        onPress={onPress}
        disabled={disabled}
        style={style}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}

// ─── Singing Bowl Visual ──────────────────────────────────────────────────────
function SingingBowl({
  isPlaying,
  selectedHz,
}: {
  isPlaying: boolean;
  selectedHz: number;
}) {
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const glowAnim = useRef(new Animated.Value(0.3)).current;
  const innerGlowAnim = useRef(new Animated.Value(0.4)).current;
  const rotateAnim = useRef(new Animated.Value(0)).current;
  const pulseLoop = useRef<Animated.CompositeAnimation | null>(null);

  useEffect(() => {
    if (isPlaying) {
      pulseLoop.current = Animated.loop(
        Animated.sequence([
          Animated.parallel([
            Animated.timing(pulseAnim, {
              toValue: 1.07,
              duration: 900,
              useNativeDriver: true,
            }),
            Animated.timing(glowAnim, {
              toValue: 0.85,
              duration: 900,
              useNativeDriver: true,
            }),
            Animated.timing(innerGlowAnim, {
              toValue: 0.9,
              duration: 900,
              useNativeDriver: true,
            }),
          ]),
          Animated.parallel([
            Animated.timing(pulseAnim, {
              toValue: 1.0,
              duration: 900,
              useNativeDriver: true,
            }),
            Animated.timing(glowAnim, {
              toValue: 0.3,
              duration: 900,
              useNativeDriver: true,
            }),
            Animated.timing(innerGlowAnim, {
              toValue: 0.4,
              duration: 900,
              useNativeDriver: true,
            }),
          ]),
        ])
      );
      pulseLoop.current.start();

      Animated.loop(
        Animated.timing(rotateAnim, {
          toValue: 1,
          duration: 8000,
          useNativeDriver: true,
        })
      ).start();
    } else {
      pulseLoop.current?.stop();
      Animated.parallel([
        Animated.timing(pulseAnim, { toValue: 1, duration: 400, useNativeDriver: true }),
        Animated.timing(glowAnim, { toValue: 0.3, duration: 400, useNativeDriver: true }),
        Animated.timing(innerGlowAnim, { toValue: 0.4, duration: 400, useNativeDriver: true }),
      ]).start();
      rotateAnim.stopAnimation();
    }
  }, [isPlaying]);

  const rotate = rotateAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  const hzText = `${selectedHz} Hz`;

  return (
    <View style={styles.bowlContainer}>
      {/* Outer glow ring */}
      <Animated.View
        style={[
          styles.bowlGlowRing,
          {
            opacity: glowAnim,
            transform: [{ scale: pulseAnim }],
          },
        ]}
      />

      {/* Rotating accent ring */}
      <Animated.View
        style={[
          styles.bowlRotatingRing,
          {
            opacity: isPlaying ? 0.6 : 0.15,
            transform: [{ rotate }],
          },
        ]}
      />

      {/* Outer circle */}
      <Animated.View
        style={[
          styles.bowlOuter,
          {
            transform: [{ scale: pulseAnim }],
          },
        ]}
      >
        {/* Middle ring */}
        <View style={styles.bowlMiddle}>
          {/* Inner circle */}
          <Animated.View
            style={[
              styles.bowlInner,
              {
                opacity: innerGlowAnim.interpolate({
                  inputRange: [0.4, 0.9],
                  outputRange: [0.7, 1.0],
                }),
              },
            ]}
          >
            {/* Center content */}
            <View style={styles.bowlCenter}>
              {isPlaying ? (
                <>
                  <Text style={styles.bowlHzText}>{hzText}</Text>
                  <Text style={styles.bowlPlayingLabel}>♪ playing</Text>
                </>
              ) : (
                <>
                  <Text style={styles.bowlHzText}>{hzText}</Text>
                  <Text style={styles.bowlIdleLabel}>tap to play</Text>
                </>
              )}
            </View>
          </Animated.View>
        </View>
      </Animated.View>

      {/* Decorative concentric rings */}
      <View style={styles.bowlRing1} pointerEvents="none" />
      <View style={styles.bowlRing2} pointerEvents="none" />
    </View>
  );
}

// ─── Progress Bar ─────────────────────────────────────────────────────────────
function ProgressBar({ progress }: { progress: number }) {
  const widthAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(widthAnim, {
      toValue: progress,
      duration: 200,
      useNativeDriver: false,
    }).start();
  }, [progress]);

  const widthInterp = widthAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
  });

  return (
    <View style={styles.progressTrack}>
      <Animated.View style={[styles.progressFill, { width: widthInterp }]} />
    </View>
  );
}

// ─── Main Screen ──────────────────────────────────────────────────────────────
export default function HomeScreen() {
  const insets = useSafeAreaInsets();

  const [selectedFreq, setSelectedFreq] = useState<FrequencyOption>(FREQUENCIES[2]); // 528 Hz default
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [fullSong, setFullSong] = useState(false);
  const [songDurationMs, setSongDurationMs] = useState(TOTAL_DURATION_MS);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isPreparingAudio, setIsPreparingAudio] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentNoteIndex, setCurrentNoteIndex] = useState(0);
  const [totalNotes, setTotalNotes] = useState(0);
  const [nowPlayingTitle, setNowPlayingTitle] = useState('');
  const [preparedNotes, setPreparedNotes] = useState<PreparedNote[] | null>(null);
  const [playbackController, setPlaybackController] = useState<PlaybackController | null>(null);
  const [cacheCleared, setCacheCleared] = useState(false);
  const [countdownSeconds, setCountdownSeconds] = useState(TOTAL_SECONDS);
  const cacheClearedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownInterval = useRef<ReturnType<typeof setInterval> | null>(null);

  const progress = totalNotes > 0 ? currentNoteIndex / totalNotes : 0;

  // ─── Countdown timer ────────────────────────────────────────────────────────
  useEffect(() => {
    if (isPlaying) {
      countdownInterval.current = setInterval(() => {
        setCountdownSeconds((prev) => {
          if (prev <= 1) {
            if (countdownInterval.current) clearInterval(countdownInterval.current);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    } else {
      if (countdownInterval.current) clearInterval(countdownInterval.current);
    }
    return () => {
      if (countdownInterval.current) clearInterval(countdownInterval.current);
    };
  }, [isPlaying]);

  const resetCountdown = useCallback((durationMs?: number) => {
    if (countdownInterval.current) clearInterval(countdownInterval.current);
    const ms = durationMs ?? songDurationMs;
    setCountdownSeconds(Math.round(ms / 1000));
  }, [songDurationMs]);

  const handleFrequencySelect = useCallback((freq: FrequencyOption) => {
    console.log('[UI] Frequency selected', { hz: freq.hz, name: freq.name });
    if (Platform.OS === 'ios') {
      Haptics.selectionAsync();
    }
    setSelectedFreq(freq);
  }, []);

  const handleStop = useCallback(() => {
    console.log('[UI] Stop button pressed');
    if (Platform.OS === 'ios') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }
    playbackController?.stop();
    setIsPlaying(false);
    setCurrentNoteIndex(0);
    resetCountdown(songDurationMs);
  }, [playbackController, resetCountdown, songDurationMs]);

  const handlePlayPause = useCallback(() => {
    if (Platform.OS === 'web') { try { getAudioContext().resume(); } catch {} }
    if (isPlaying) {
      console.log('[UI] Pause button pressed');
      handleStop();
    } else if (preparedNotes && preparedNotes.length > 0) {
      console.log('[UI] Play button pressed', { noteCount: preparedNotes.length });
      if (Platform.OS === 'ios') {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      resetCountdown(songDurationMs);
      setCurrentNoteIndex(0);
      setIsPlaying(true);
      const controller = playMelodySequence(
        preparedNotes,
        (idx) => setCurrentNoteIndex(idx),
        () => {
          setIsPlaying(false);
          setCurrentNoteIndex(0);
        }
      );
      setPlaybackController(controller);
    }
  }, [isPlaying, preparedNotes, handleStop, resetCountdown, songDurationMs]);

  const handleClearCache = useCallback(async () => {
    console.log('[UI] Clear Cache button pressed');
    if (Platform.OS === 'ios') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    try {
      await clearMelodyCache();
      if (cacheClearedTimer.current) clearTimeout(cacheClearedTimer.current);
      setCacheCleared(true);
      cacheClearedTimer.current = setTimeout(() => setCacheCleared(false), 2500);
    } catch (err) {
      Alert.alert('Error', 'Failed to clear cache.');
      console.error('[UI] Clear cache error', err);
    }
  }, []);

  const handlePlayPlainFrequency = useCallback(async () => {
    console.log('[UI] Play Plain Frequency button pressed', { hz: selectedFreq.hz });
    if (Platform.OS === 'ios') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }

    // Stop any current playback
    playbackController?.stop();
    setIsPlaying(false);
    setCurrentNoteIndex(0);
    setSongDurationMs(TOTAL_DURATION_MS);
    resetCountdown(TOTAL_DURATION_MS);

    // Cleanup old notes
    if (preparedNotes) {
      cleanupNoteFiles(preparedNotes).catch(() => {});
      setPreparedNotes(null);
    }

    setIsPreparingAudio(true);
    setError(null);

    const plainTitle = `${selectedFreq.hz} Hz — Pure Tone`;
    setNowPlayingTitle(plainTitle);

    try {
      const rawNotes: MelodyNote[] = [{ semitone_offset: 0, duration_ms: TOTAL_DURATION_MS, velocity: 0.7 }];
      console.log('[Audio] Preparing plain tone', { hz: selectedFreq.hz, duration_ms: TOTAL_DURATION_MS });
      const notes = await prepareMelodyNotes(rawNotes, selectedFreq.hz);
      setTotalNotes(notes.length);
      setPreparedNotes(notes);
      setIsPreparingAudio(false);

      console.log('[UI] Auto-playing plain tone');
      resetCountdown(TOTAL_DURATION_MS);
      setCurrentNoteIndex(0);
      setIsPlaying(true);
      const controller = playMelodySequence(
        notes,
        (idx) => setCurrentNoteIndex(idx),
        () => {
          setIsPlaying(false);
          setCurrentNoteIndex(0);
        }
      );
      setPlaybackController(controller);
    } catch (err: unknown) {
      console.error('[UI] Play plain frequency error', err);
      setIsPreparingAudio(false);
      const message = err instanceof Error ? err.message : 'Something went wrong. Please try again.';
      setError(message);
    }
  }, [selectedFreq, playbackController, preparedNotes, resetCountdown]);

  const handleGenerate = useCallback(async () => {
    if (Platform.OS === 'web') { try { getAudioContext().resume(); } catch {} }
    const trimmedUrl = youtubeUrl.trim();
    if (!trimmedUrl) {
      setError('Please paste a YouTube URL first.');
      return;
    }
    const isValidYouTube = trimmedUrl.includes('youtube.com') || trimmedUrl.includes('youtu.be');
    if (!isValidYouTube) {
      setError('Please paste a valid YouTube URL (youtube.com or youtu.be)');
      return;
    }

    const modeSuffix = fullSong ? '_full' : '_chorus';
    console.log('[UI] Generate Melody button pressed', {
      youtubeUrl: trimmedUrl,
      frequencyHz: selectedFreq.hz,
      fullSong,
    });

    if (Platform.OS === 'ios') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }

    // Stop any current playback
    playbackController?.stop();
    setIsPlaying(false);
    setCurrentNoteIndex(0);
    resetCountdown(TOTAL_DURATION_MS);

    // Cleanup old notes
    if (preparedNotes) {
      cleanupNoteFiles(preparedNotes).catch(() => {});
      setPreparedNotes(null);
    }

    setIsGenerating(true);
    setError(null);
    setNowPlayingTitle('');

    try {
      // Check cache first — key includes mode suffix
      const cacheUrl = trimmedUrl + modeSuffix;
      const cached = await getCachedMelody(cacheUrl, selectedFreq.hz);
      let rawNotes = cached;
      let resolvedDurationMs = TOTAL_DURATION_MS;

      if (cached) {
        console.log(`[UI] Cache hit for "${trimmedUrl}" at ${selectedFreq.hz}Hz (${fullSong ? 'full' : 'chorus'}) — skipping API call`);
        setIsGenerating(false);
        setNowPlayingTitle(trimmedUrl);
      } else {
        const requestBody: Record<string, unknown> = {
          youtube_url: trimmedUrl,
          base_frequency_hz: selectedFreq.hz,
        };
        if (fullSong) requestBody.full_song = true;

        console.log('[Network] POST /api/melody/generate', requestBody);

        const response = await fetch(`${API_BASE}/api/melody/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody),
        });

        if (!response.ok) {
          const errText = await response.text();
          console.warn('[Network] /api/melody/generate failed', { status: response.status, body: errText });
          throw new Error(`Server error (${response.status}): ${errText.slice(0, 120)}`);
        }

        const data = await response.json();
        console.log('[Network] /api/melody/generate success', {
          noteCount: data.notes?.length,
          tempo_bpm: data.tempo_bpm,
          title_display: data.title_display,
          total_duration_ms: data.total_duration_ms,
        });

        if (!data.notes || !Array.isArray(data.notes) || data.notes.length === 0) {
          throw new Error('No melody notes returned from server.');
        }

        resolvedDurationMs = data.total_duration_ms || TOTAL_DURATION_MS;
        rawNotes = data.notes;
        setIsGenerating(false);

        // Save to cache (mode-keyed)
        await setCachedMelody(cacheUrl, selectedFreq.hz, data.notes);

        setNowPlayingTitle(data.title_display || trimmedUrl);
      }

      if (!rawNotes) throw new Error('No melody notes available.');

      setSongDurationMs(resolvedDurationMs);

      // Enforce target duration client-side
      const loopedRaw = enforceExactDuration(rawNotes, resolvedDurationMs);
      const loopedTotal = loopedRaw.reduce((s, n) => s + n.duration_ms, 0);
      if (loopedTotal !== rawNotes.reduce((s: number, n: MelodyNote) => s + n.duration_ms, 0)) {
        console.log('[Audio] Notes looped to enforce target duration', {
          originalCount: rawNotes.length,
          loopedCount: loopedRaw.length,
          totalMs: loopedTotal,
          targetMs: resolvedDurationMs,
        });
      }

      setIsPreparingAudio(true);
      const notes = await prepareMelodyNotes(loopedRaw, selectedFreq.hz);
      setTotalNotes(notes.length);
      setPreparedNotes(notes);
      setIsPreparingAudio(false);

      // Auto-play
      console.log('[UI] Auto-playing melody after generation');
      resetCountdown(resolvedDurationMs);
      setCurrentNoteIndex(0);
      setIsPlaying(true);
      const controller = playMelodySequence(
        notes,
        (idx) => setCurrentNoteIndex(idx),
        () => {
          setIsPlaying(false);
          setCurrentNoteIndex(0);
        }
      );
      setPlaybackController(controller);
      setYoutubeUrl('');
    } catch (err: unknown) {
      console.error('[UI] Generate melody error', err);
      setIsGenerating(false);
      setIsPreparingAudio(false);
      const message = err instanceof Error ? err.message : 'Something went wrong. Please try again.';
      setError(message);
    }
  }, [youtubeUrl, selectedFreq, fullSong, playbackController, preparedNotes, resetCountdown]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      playbackController?.stop();
      if (preparedNotes) {
        cleanupNoteFiles(preparedNotes).catch(() => {});
      }
      if (cacheClearedTimer.current) clearTimeout(cacheClearedTimer.current);
      if (countdownInterval.current) clearInterval(countdownInterval.current);
    };
  }, []);

  const isLoading = isGenerating || isPreparingAudio;
  const loadingLabel = isGenerating ? 'Generating melody…' : 'Preparing audio…';
  const hasNowPlaying = !!nowPlayingTitle && preparedNotes !== null;
  const countdownDisplay = formatCountdown(countdownSeconds);
  const freqTimerLine = `${selectedFreq.hz} Hz · ${selectedFreq.name}  ·  ${countdownDisplay}`;
  const generateDisabled = isLoading || !youtubeUrl.trim();

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 40 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.appTitle}>DMJ: Healing Frequencies</Text>
          <Text style={styles.appSubtitle}>Healing Frequencies</Text>
        </View>

        {/* Bowl Visual */}
        <View style={styles.bowlSection}>
          <SingingBowl isPlaying={isPlaying} selectedHz={selectedFreq.hz} />
        </View>

        {/* Frequency Selector */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Healing Frequencies</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.freqRow}
          >
            {FREQUENCIES.map((freq) => {
              const isSelected = freq.hz === selectedFreq.hz;
              return (
                <AnimatedPressable
                  key={freq.hz}
                  onPress={() => handleFrequencySelect(freq)}
                  scaleValue={0.94}
                >
                  <View style={[styles.freqPill, isSelected && styles.freqPillActive]}>
                    <Text style={[styles.freqPillHz, isSelected && styles.freqPillHzActive]}>
                      {freq.label}
                    </Text>
                    <Text style={[styles.freqPillName, isSelected && styles.freqPillNameActive]}>
                      {freq.name}
                    </Text>
                  </View>
                </AnimatedPressable>
              );
            })}
          </ScrollView>
        </View>

        {/* Play Plain Frequency Button */}
        <AnimatedPressable
          onPress={handlePlayPlainFrequency}
          disabled={isLoading}
          scaleValue={0.97}
        >
          <View style={[styles.plainFreqBtn, isLoading && styles.plainFreqBtnDisabled]}>
            {isPreparingAudio && !isGenerating ? (
              <View style={styles.generateBtnRow}>
                <ActivityIndicator color={C.gold} size="small" style={{ marginRight: 10 }} />
                <Text style={styles.plainFreqBtnText}>Preparing audio…</Text>
              </View>
            ) : (
              <Text style={styles.plainFreqBtnText}>Play Plain Frequency</Text>
            )}
          </View>
        </AnimatedPressable>

        {/* YouTube URL Input */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>YouTube Song URL</Text>
          <TextInput
            style={styles.urlInput}
            value={youtubeUrl}
            onChangeText={(text) => {
              setYoutubeUrl(text);
              if (error) setError(null);
            }}
            placeholder="Paste YouTube URL — e.g. youtube.com/watch?v=..."
            placeholderTextColor={C.textMuted}
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={handleGenerate}
            editable={!isLoading}
          />
          <Text style={styles.urlHelperText}>
            The song title will be extracted from the URL — no audio is downloaded
          </Text>
        </View>

        {/* Error */}
        {error && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {/* Mode Toggle */}
        <View style={styles.modeToggleContainer}>
          <View style={styles.modeToggleTrack}>
            <Pressable
              style={[styles.modeToggleOption, !fullSong && styles.modeToggleOptionActive]}
              onPress={() => {
                console.log('[UI] Mode toggle pressed: Chorus');
                setFullSong(false);
              }}
            >
              <Text style={[styles.modeToggleText, !fullSong && styles.modeToggleTextActive]}>
                Chorus (1:11)
              </Text>
            </Pressable>
            <Pressable
              style={[styles.modeToggleOption, fullSong && styles.modeToggleOptionActive]}
              onPress={() => {
                console.log('[UI] Mode toggle pressed: Full Song');
                setFullSong(true);
              }}
            >
              <Text style={[styles.modeToggleText, fullSong && styles.modeToggleTextActive]}>
                Full Song
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Generate Button */}
        <AnimatedPressable
          onPress={handleGenerate}
          disabled={generateDisabled}
          style={styles.generateBtn}
          scaleValue={0.97}
        >
          <View style={[styles.generateBtnInner, generateDisabled && styles.generateBtnDisabled]}>
            {isLoading ? (
              <View style={styles.generateBtnRow}>
                <ActivityIndicator color={C.bg} size="small" style={{ marginRight: 10 }} />
                <Text style={styles.generateBtnText}>{loadingLabel}</Text>
              </View>
            ) : (
              <Text style={styles.generateBtnText}>Generate Frequency</Text>
            )}
          </View>
        </AnimatedPressable>

        {/* Now Playing Card */}
        {hasNowPlaying && (
          <View style={styles.nowPlayingCard}>
            <View style={styles.nowPlayingHeader}>
              <View style={styles.nowPlayingDot} />
              <Text style={styles.nowPlayingLabel}>Now Playing</Text>
            </View>
            <Text style={styles.nowPlayingTitle} numberOfLines={2}>
              {nowPlayingTitle}
            </Text>
            <Text style={styles.nowPlayingFreq}>
              {freqTimerLine}
            </Text>

            <ProgressBar progress={progress} />

            <View style={styles.playbackControls}>
              <AnimatedPressable onPress={handlePlayPause} scaleValue={0.92}>
                <View style={styles.playBtn}>
                  <Text style={styles.playBtnIcon}>{isPlaying ? '⏸' : '▶'}</Text>
                </View>
              </AnimatedPressable>

              <AnimatedPressable onPress={handleStop} scaleValue={0.92}>
                <View style={styles.stopBtn}>
                  <Text style={styles.stopBtnIcon}>⏹</Text>
                </View>
              </AnimatedPressable>
            </View>
          </View>
        )}

        {/* Clear Cache */}
        <View style={styles.clearCacheRow}>
          <AnimatedPressable onPress={handleClearCache} scaleValue={0.95}>
            <View style={styles.clearCacheBtn}>
              <Text style={styles.clearCacheBtnText}>Clear Melody Cache</Text>
            </View>
          </AnimatedPressable>
          {cacheCleared && (
            <Text style={styles.cacheClearedText}>Cache cleared</Text>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const BOWL_SIZE = 220;
const BOWL_MIDDLE = 160;
const BOWL_INNER = 100;

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: C.bg,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 8,
    gap: 28,
  },

  // Header
  header: {
    alignItems: 'center',
    paddingTop: 8,
    gap: 4,
  },
  appTitle: {
    fontSize: 30,
    fontWeight: '700',
    color: C.goldBright,
    letterSpacing: -0.5,
    fontFamily: Platform.OS === 'ios' ? 'Georgia' : 'serif',
  },
  appSubtitle: {
    fontSize: 13,
    color: C.textSub,
    letterSpacing: 2.5,
    textTransform: 'uppercase',
    fontWeight: '500',
  },

  // Bowl
  bowlSection: {
    alignItems: 'center',
    justifyContent: 'center',
    height: BOWL_SIZE + 60,
  },
  bowlContainer: {
    width: BOWL_SIZE,
    height: BOWL_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bowlGlowRing: {
    position: 'absolute',
    width: BOWL_SIZE + 40,
    height: BOWL_SIZE + 40,
    borderRadius: (BOWL_SIZE + 40) / 2,
    backgroundColor: C.goldGlow,
  },
  bowlRotatingRing: {
    position: 'absolute',
    width: BOWL_SIZE + 10,
    height: BOWL_SIZE + 10,
    borderRadius: (BOWL_SIZE + 10) / 2,
    borderWidth: 1.5,
    borderColor: C.goldBright,
    borderStyle: 'dashed',
  },
  bowlOuter: {
    width: BOWL_SIZE,
    height: BOWL_SIZE,
    borderRadius: BOWL_SIZE / 2,
    borderWidth: 2.5,
    borderColor: C.gold,
    backgroundColor: 'rgba(201,168,76,0.07)',
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0 0 24px rgba(201,168,76,0.25)',
  },
  bowlMiddle: {
    width: BOWL_MIDDLE,
    height: BOWL_MIDDLE,
    borderRadius: BOWL_MIDDLE / 2,
    borderWidth: 1.5,
    borderColor: 'rgba(232,201,106,0.5)',
    backgroundColor: 'rgba(201,168,76,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bowlInner: {
    width: BOWL_INNER,
    height: BOWL_INNER,
    borderRadius: BOWL_INNER / 2,
    backgroundColor: 'rgba(201,168,76,0.18)',
    borderWidth: 1,
    borderColor: C.goldBright,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bowlCenter: {
    alignItems: 'center',
    gap: 2,
  },
  bowlHzText: {
    fontSize: 15,
    fontWeight: '700',
    color: C.goldBright,
    letterSpacing: 0.5,
  },
  bowlPlayingLabel: {
    fontSize: 10,
    color: C.playing,
    letterSpacing: 1,
    fontWeight: '600',
  },
  bowlIdleLabel: {
    fontSize: 9,
    color: C.textSub,
    letterSpacing: 0.8,
  },
  bowlRing1: {
    position: 'absolute',
    width: BOWL_SIZE - 30,
    height: BOWL_SIZE - 30,
    borderRadius: (BOWL_SIZE - 30) / 2,
    borderWidth: 0.5,
    borderColor: 'rgba(201,168,76,0.12)',
    pointerEvents: 'none',
  },
  bowlRing2: {
    position: 'absolute',
    width: BOWL_SIZE - 60,
    height: BOWL_SIZE - 60,
    borderRadius: (BOWL_SIZE - 60) / 2,
    borderWidth: 0.5,
    borderColor: 'rgba(201,168,76,0.08)',
    pointerEvents: 'none',
  },

  // Section
  section: {
    gap: 12,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: C.textSub,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },

  // Frequency pills
  freqRow: {
    gap: 10,
    paddingVertical: 4,
    paddingHorizontal: 2,
  },
  freqPill: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
    alignItems: 'center',
    gap: 3,
    minWidth: 72,
  },
  freqPillActive: {
    backgroundColor: 'rgba(201,168,76,0.15)',
    borderColor: C.gold,
  },
  freqPillHz: {
    fontSize: 13,
    fontWeight: '700',
    color: C.textSub,
    letterSpacing: 0.3,
  },
  freqPillHzActive: {
    color: C.goldBright,
  },
  freqPillName: {
    fontSize: 10,
    color: C.textMuted,
    fontWeight: '500',
    letterSpacing: 0.5,
  },
  freqPillNameActive: {
    color: C.gold,
  },

  // Plain Frequency Button
  plainFreqBtn: {
    borderWidth: 1.5,
    borderColor: C.gold,
    borderRadius: 14,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  plainFreqBtnDisabled: {
    opacity: 0.5,
  },
  plainFreqBtnText: {
    fontSize: 15,
    fontWeight: '600',
    color: C.gold,
    letterSpacing: 0.3,
  },

  urlInput: {
    backgroundColor: C.surfaceAlt,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 15,
    color: C.text,
    fontWeight: '400',
  },
  urlHelperText: {
    fontSize: 12,
    color: C.textSub,
    lineHeight: 17,
  },

  // Error
  errorBox: {
    backgroundColor: 'rgba(224,82,82,0.1)',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(224,82,82,0.3)',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  errorText: {
    fontSize: 13,
    color: C.danger,
    lineHeight: 18,
  },

  // Generate button
  generateBtn: {
    borderRadius: 16,
  },
  generateBtnInner: {
    backgroundColor: C.gold,
    borderRadius: 16,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 54,
  },
  generateBtnDisabled: {
    opacity: 0.5,
  },
  generateBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  generateBtnText: {
    fontSize: 16,
    fontWeight: '700',
    color: C.bg,
    letterSpacing: 0.3,
  },

  // Now Playing Card
  nowPlayingCard: {
    backgroundColor: C.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.border,
    padding: 20,
    gap: 12,
    boxShadow: '0 4px 24px rgba(201,168,76,0.12)',
  },
  nowPlayingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  nowPlayingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: C.playing,
  },
  nowPlayingLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: C.gold,
    letterSpacing: 1.5,
    textTransform: 'uppercase',
  },
  nowPlayingTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: C.text,
    lineHeight: 24,
  },
  nowPlayingFreq: {
    fontSize: 13,
    color: C.textSub,
    fontWeight: '500',
  },

  // Progress bar
  progressTrack: {
    height: 3,
    backgroundColor: 'rgba(201,168,76,0.15)',
    borderRadius: 2,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: C.gold,
    borderRadius: 2,
  },

  // Playback controls
  playbackControls: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 4,
  },
  playBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: C.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBtnIcon: {
    fontSize: 20,
    color: C.bg,
  },
  stopBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: C.surfaceAlt,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopBtnIcon: {
    fontSize: 18,
    color: C.textSub,
  },

  // Mode Toggle
  modeToggleContainer: {
    alignItems: 'center',
  },
  modeToggleTrack: {
    flexDirection: 'row',
    backgroundColor: C.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    padding: 3,
  },
  modeToggleOption: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 16,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeToggleOptionActive: {
    backgroundColor: 'rgba(201,168,76,0.18)',
    borderWidth: 1,
    borderColor: C.gold,
  },
  modeToggleText: {
    fontSize: 13,
    fontWeight: '600',
    color: C.textSub,
    letterSpacing: 0.2,
  },
  modeToggleTextActive: {
    color: C.goldBright,
  },

  // Clear Cache
  clearCacheRow: {
    alignItems: 'center',
    gap: 8,
  },
  clearCacheBtn: {
    borderWidth: 1,
    borderColor: 'rgba(201,168,76,0.35)',
    borderRadius: 10,
    paddingHorizontal: 18,
    paddingVertical: 9,
  },
  clearCacheBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: 'rgba(201,168,76,0.6)',
    letterSpacing: 0.8,
  },
  cacheClearedText: {
    fontSize: 11,
    color: 'rgba(201,168,76,0.5)',
    letterSpacing: 0.5,
  },
});
