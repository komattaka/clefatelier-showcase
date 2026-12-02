export type Locale = "ja" | "en" | "de";

export const LOCALE_STORAGE_KEY = "clefatelier-locale";

export const LOCALE_OPTIONS: Array<{ id: Locale; label: string; shortLabel: string }> = [
  { id: "ja", label: "日本語", shortLabel: "JA" },
  { id: "en", label: "English", shortLabel: "EN" },
  { id: "de", label: "Deutsch", shortLabel: "DE" },
];

export type InstrumentCategoryKey = "classical" | "acoustic" | "electric" | "piano";
export type InstrumentConfigKey =
  | "classical_guitar"
  | "classical_guitar_fast"
  | "acoustic_guitar"
  | "acoustic_guitar_fast"
  | "electric_guitar"
  | "piano"
  | "piano_fast";

export interface LocalizedInstrumentMeta {
  label: string;
  categoryLabel: string;
  modeTitle: string;
  description: string;
  highlights: [string, string];
  demoTitle: string;
}

export interface TranslationDict {
  header: {
    brandName: string;
    subtitle: string;
    darkMode: string;
    lightMode: string;
    switchToDarkTitle: string;
    switchToLightTitle: string;
    waveformLabel: string;
    statusReady: string;
    statusTranscribing: string;
    languageMenuTitle: string;
  };
  uploader: {
    compactUploadedPrefix: string;
    compactDemoLabel: string;
    compactOptionsBtn: string;
    compactUploadNewBtn: string;
    audioIngestionReady: string;
    cancelledNoticeText: string;
    cardTitle: string;
    supportsFormats: string;
    collapseBtn: string;
    durationLabel: string;
    readyToTranscribe: string;
    dropzoneHeadlinePrefix: string;
    dropzoneSelectFile: string;
    dropzoneSubtext: string;
    selectedConfigLabel: string;
    bandMixLabel: string;
    soloPlayLabel: string;
    changeSettingsBtn: string;
    transcribingBtn: string;
    transcribeSelectedBtn: string;
    selectAudioToTranscribeBtn: string;
    openOptionsBtn: string;
    cancelBtn: string;
    tryDemoBtn: string;
    tryDemoTitle: string;
    elapsedPrefix: string;
    etaPrefix: string;
    modalDemoHeading: string;
    modalUploadHeading: string;
    closeLabel: string;
    scoreTitleCreditsLabel: string;
    editableAfterBadge: string;
    titlePlaceholder: string;
    composerLabel: string;
    composerPlaceholder: string;
    arrangerLabel: string;
    arrangerPlaceholder: string;
    step1Instrument: string;
    step2PrecisionSpeed: string;
    step3SourceConfig: string;
    stepTuningCapoDemo: string;
    stepTuningCapoUpload: string;
    sourceSoloTitle: string;
    sourceSoloDesc: string;
    sourceBandTitle: string;
    sourceBandDesc: string;
    tuningAdvisorHint: string;
    modalCancelBtn: string;
    startDemoBtn: string;
    startUploadBtn: string;
    jobSteps: {
      QUEUED: string;
      SEPARATING: string;
      TRANSCRIBING: string;
      OPTIMIZING: string;
      COMPLETED: string;
      FAILED: string;
    };
    categories: Record<InstrumentCategoryKey, { label: string; subLabel: string }>;
    instruments: Record<InstrumentConfigKey, LocalizedInstrumentMeta>;
    defaultTitlePrefix: string;
    engineLabel: string;
    localBackendErrorPrefix: string;
    localBackendErrorSuffix: string;
  };
  waveform: {
    title: string;
    toggleLoopTitle: string;
    playRealAudio: string;
    pauseRealAudio: string;
    volumeAriaLabel: string;
  };
  editor: {
    emptyTitle: string;
    emptyBodyPrefix: string;
    emptyBodyBtnName: string;
    emptyBodySuffix: string;
    scoreTitlePlaceholder: string;
    arrangerPlaceholder: string;
    composerPlaceholder: string;
    notesCountSuffix: string;
    pianoGrandStaffBadge: string;
    pedalTooltip: string;
    harmonicsLabel: string;
    harmonicsTooltip: string;
    repeatUnifiedLabel: string;
    repeatMeasuresUnit: string;
    fretboardBtn: string;
    exportBtn: string;
    playMidi: string;
    pauseMidi: string;
    stopTooltip: string;
    measurePrefix: string;
    dockDetailOn: string;
    dockDetailOff: string;
    tuningSettingLabel: string;
    dropDLabel: string;
    repeatsLabel: string;
    capoDetailedLabel: string;
    meterLabel: string;
    tempoScaleLabel: string;
    recalculatingLabel: string;
    advisorRecommendedPrefix: string;
    advisorRecommendedSuffix: string;
    advisorOptimalPrefix: string;
    advisorOptimalSuffix: string;
    openStringRatioLabel: string;
    applyRecommendedBtn: string;
    pinnedCountPrefix: string;
    pinnedUnit: string;
    clearPinsBtn: string;
    dragWindowTitle: string;
    voiceLabel: string;
    voiceMelodyHint: string;
    voiceAccompHint: string;
    pianoRightHand: string;
    pianoLeftHand: string;
    pinnedHereBadge: string;
    resetPosBtn: string;
    chordPeersLabel: string;
    stringUnit: string;
    arpeggioPrefix: string;
    arpeggioToggleTitle: string;
    tabFingeringMode: string;
    tabPitchMode: string;
    fingeringHelpPrefix: string;
    fingeringHelpSuffix: string;
    openStringTag: string;
    pinHereBtn: string;
    unpinHereBtn: string;
    voiceToggleBtn: string;
    pitchHelp: string;
    deleteNoteBtn: string;
    pianoSelectedPrefix: string;
    pianoDeleteBtn: string;
    revoiceRollbackError: string;
    defaultTrackName: string;
    exportPrintPdf: string;
    fretboardTitle: string;
    capoMountedSuffix: string;
    detectedChordsPrefix: string;
    stringOpenHeader: string;
    openFretLabel: string;
    advisorFallbackDropD: string;
    advisorFallbackBalanced: string;
    advisorFallbackCapo: string;
    advisorFallbackOpenRatio: string;
    noteTitlePlayable: string;
    noteTitleUnavailable: string;
    voiceToggleTitle: string;
    octaveDownTitle: string;
    semitoneDownTitle: string;
    semitoneUpTitle: string;
    octaveUpTitle: string;
    fretInputAriaLabel: string;
  };
}

export const FORBIDDEN_INTERNAL_TERMS: RegExp[] = [
  /AutoTranscribe/i,
  /\b4-Stage\b/i,
  /\bStages?\s*[1-4]\b/i,
  /\bAMT\b/,
  /Clean Local/i,
];

export function formatI18nTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : `{${key}}`
  );
}

function collectDictionaryLeaves(obj: unknown, prefix = ""): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  if (!obj || typeof obj !== "object") return out;
  for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof val === "string") {
      out.push([path, val]);
    } else if (Array.isArray(val)) {
      val.forEach((item, idx) => out.push([`${path}[${idx}]`, String(item)]));
    } else if (val && typeof val === "object") {
      out.push(...collectDictionaryLeaves(val, path));
    }
  }
  return out;
}

export function validateTranslationsDict(
  translations: Record<Locale, TranslationDict> = TRANSLATIONS
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const canonicalLeaves = collectDictionaryLeaves(translations.en);
  const canonicalKeys = canonicalLeaves.map(([k]) => k);

  for (const loc of ["ja", "en", "de"] as const) {
    const dict = translations[loc];
    if (!dict) {
      errors.push(`Missing locale dictionary: ${loc}`);
      continue;
    }
    const leaves = collectDictionaryLeaves(dict);
    const keys = leaves.map(([k]) => k);
    if (keys.length !== canonicalKeys.length || keys.some((k, idx) => k !== canonicalKeys[idx])) {
      errors.push(`Locale '${loc}' keys diverge from canonical 'en' structure`);
    }
    if (dict.header?.brandName !== "ClefAtelier") {
      errors.push(`Locale '${loc}' header.brandName must be 'ClefAtelier'`);
    }
    for (const [keyPath, text] of leaves) {
      if (text.trim().length === 0) {
        errors.push(`Empty translation string at ${loc}.${keyPath}`);
      }
      for (const forbidden of FORBIDDEN_INTERNAL_TERMS) {
        if (forbidden.test(text)) {
          errors.push(`Forbidden legacy/jargon pattern ${forbidden} found at ${loc}.${keyPath}: "${text}"`);
        }
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

export function resolveInitialLocale(stored: string | null | undefined, navigatorLanguage?: string | null): Locale {
  if (stored === "ja" || stored === "en" || stored === "de") {
    return stored;
  }
  const nav = (navigatorLanguage || "").trim().toLowerCase();
  if (nav.startsWith("de")) return "de";
  if (nav.startsWith("en")) return "en";
  if (nav.startsWith("ja")) return "ja";
  return "ja";
}

export const TRANSLATIONS: Record<Locale, TranslationDict> = {
  ja: {
    header: {
      brandName: "ClefAtelier",
      subtitle: "音源からの採譜 ＆ インタラクティブ運指・編曲アトリエ",
      darkMode: "ダークモード",
      lightMode: "ライトモード",
      switchToDarkTitle: "ダークモードに切替",
      switchToLightTitle: "ライトモードに切替",
      waveformLabel: "原曲オーディオ波形",
      statusReady: "採譜の準備完了",
      statusTranscribing: "採譜中…",
      languageMenuTitle: "表示言語を切替 (日本語 / English / Deutsch)",
    },
    uploader: {
      compactUploadedPrefix: "音源:",
      compactDemoLabel: "サンプル音源をロード済み",
      compactOptionsBtn: "採譜オプション",
      compactUploadNewBtn: "＋ 新しい音源をアップロード",
      audioIngestionReady: "音源読み込み待機中",
      cancelledNoticeText: "採譜をキャンセルしました。",
      cardTitle: "音源をアップロード（ソロ演奏・バンド音源）",
      supportsFormats: "WAV / MP3 / FLAC / M4A 対応",
      collapseBtn: "折りたたむ",
      durationLabel: "曲長",
      readyToTranscribe: "採譜の準備完了",
      dropzoneHeadlinePrefix: "ギター・ピアノ音源ファイルをドラッグ＆ドロップ、または",
      dropzoneSelectFile: "ファイルを選択",
      dropzoneSubtext: "ファイルを選ぶと採譜オプション設定が開きます（採譜後でも Drop D やカポを自由に変更可能）",
      selectedConfigLabel: "選択中の設定:",
      bandMixLabel: "バンド分離あり",
      soloPlayLabel: "ソロ演奏",
      changeSettingsBtn: "設定を変更",
      transcribingBtn: "楽譜を作成中…",
      transcribeSelectedBtn: "選択した音源を採譜",
      selectAudioToTranscribeBtn: "音源ファイルを選択して採譜",
      openOptionsBtn: "採譜オプションを開く",
      cancelBtn: "キャンセル",
      tryDemoBtn: "サンプル曲で試す",
      tryDemoTitle: "サンプル曲を選択して採譜オプションを確認・試用する",
      elapsedPrefix: "経過",
      etaPrefix: "目安 ~",
      modalDemoHeading: "デモ音源の採譜オプションを設定",
      modalUploadHeading: "採譜オプションを設定",
      closeLabel: "閉じる",
      scoreTitleCreditsLabel: "楽譜タイトル・クレジット",
      editableAfterBadge: "✨ 採譜後でも変更OK",
      titlePlaceholder: "曲名を入力...",
      composerLabel: "作曲者 (任意・空白可)",
      composerPlaceholder: "例: F. Tárrega / 植松 伸夫",
      arrangerLabel: "編曲 / 演奏者 (任意・空白可)",
      arrangerPlaceholder: "例: Solo Guitar Arr. / 演奏者名",
      step1Instrument: "1. 演奏している楽器を選ぶ",
      step2PrecisionSpeed: "2. 採譜の精度とスピードを選ぶ",
      step3SourceConfig: "3. 音源の収録構成",
      stepTuningCapoDemo: "3. チューニング・カポ",
      stepTuningCapoUpload: "4. チューニング・カポ",
      sourceSoloTitle: "ソロ演奏（推奨）",
      sourceSoloDesc: "単独楽器の録音。音源分離を行わず高速かつクリアに採譜します。",
      sourceBandTitle: "バンド・伴奏入り (音源分離あり)",
      sourceBandDesc: "歌やドラムが混ざる音源から該当パートを抜き出してから採譜します（追加時間あり）。",
      tuningAdvisorHint:
        "迷ったら Standard のままで大丈夫です。採譜後に開放弦率から Drop D やカポ位置の適合スコアを自動計算し、下部ドックから 1 クリックで再配置できます。",
      modalCancelBtn: "キャンセル",
      startDemoBtn: "この設定でデモを採譜",
      startUploadBtn: "この設定で採譜を開始",
      jobSteps: {
        QUEUED: "音源を準備中…",
        SEPARATING: "音源を解析中…",
        TRANSCRIBING: "音程・リズムを聴き取り中…",
        OPTIMIZING: "弾きやすい運指を計算・清書中…",
        COMPLETED: "採譜と楽譜の清書が完了しました！",
        FAILED: "処理中にエラーが発生しました",
      },
      categories: {
        classical: { label: "クラシックギター", subLabel: "ナイロン弦・ソロ" },
        acoustic: { label: "アコースティック", subLabel: "鉄弦・フォーク" },
        electric: { label: "エレキギター", subLabel: "クリーン / 歪み" },
        piano: { label: "ピアノ (大譜表)", subLabel: "88鍵・右手/左手" },
      },
      instruments: {
        classical_guitar: {
          label: "クラシックギター — 高精度おすすめ (DSP + Viterbi)",
          categoryLabel: "クラシックギター",
          modeTitle: "高精度モード（おすすめ）",
          description:
            "ソロ／多声クラシックギター向けに、高域の旋律と低音弦の持続音（2声部）を分離しつつ無理のない運指を最適化します。",
          highlights: ["2声部・アルペジオ対応", "開放弦・ローポジション優先"],
          demoTitle: "ClefAtelier 合成ギター練習曲 (ホ短調)",
        },
        classical_guitar_fast: {
          label: "クラシックギター — 高速プレビュー (DSP + Viterbi)",
          categoryLabel: "クラシックギター",
          modeTitle: "高速プレビューモード",
          description:
            "長尺音源のテンポ・調・コード感を素早く確認したいとき向けの軽量モードです。",
          highlights: ["待ち時間を大幅短縮", "長尺音源の試聴・下書き向け"],
          demoTitle: "ClefAtelier 合成ギター練習曲 (高速プレビュー)",
        },
        acoustic_guitar: {
          label: "アコースティックギター — 高精度おすすめ (DSP + Viterbi)",
          categoryLabel: "アコースティックギター",
          modeTitle: "高精度モード（おすすめ）",
          description:
            "スティール弦のソロや弾き語り向けの高精度設定です。指板上のポジション（弦・フレット）推定とコード検出を優先します。",
          highlights: ["指弾き・アルペジオ両対応", "コード名・運指を高精度推定"],
          demoTitle: "ClefAtelier 合成ギター練習曲 (アコースティック)",
        },
        acoustic_guitar_fast: {
          label: "アコースティックギター — 高速プレビュー (DSP + Viterbi)",
          categoryLabel: "アコースティックギター",
          modeTitle: "高速プレビューモード",
          description:
            "コード進行やリズム構成を短時間で素早く楽譜化する軽量モードです。長尺曲の確認やカポ比較に向いています。",
          highlights: ["スピーディーに全体を確認", "軽快な動作"],
          demoTitle: "ClefAtelier 合成ギター練習曲 (アコギ高速)",
        },
        electric_guitar: {
          label: "エレキギター — クリーン / ドライブ (DSP + Viterbi)",
          categoryLabel: "エレキギター",
          modeTitle: "エレキギター標準モード",
          description:
            "クリーンからオーバードライブまで、エレキギター特有の単音リードやパワーコードに対応した設定です。",
          highlights: ["ベンド・単音リード対応", "軽量・高速処理"],
          demoTitle: "ClefAtelier 合成ギター練習曲 (エレキ設定)",
        },
        piano: {
          label: "ピアノ (大譜表) — 高精度おすすめ (DSP + 2声DP)",
          categoryLabel: "ピアノ (大譜表)",
          modeTitle: "88鍵 高精度大譜表モード（おすすめ）",
          description:
            "88鍵音域の音響解析と空間DPにより、右手（ト音記号）と左手（ヘ音記号）へ精密に振り分けて大譜表へ清書します。",
          highlights: ["右手/左手の2段大譜表", "和音・アルペジオ対応"],
          demoTitle: "ClefAtelier 合成ピアノ練習曲 (大譜表)",
        },
        piano_fast: {
          label: "ピアノ (大譜表) — 高速プレビュー (DSP + 2声DP)",
          categoryLabel: "ピアノ (大譜表)",
          modeTitle: "ピアノ高速プレビューモード",
          description:
            "ピアノ曲のメロディラインやコードの流れを手早く大譜表へ起こしたいときの軽量プレビューモードです。",
          highlights: ["素早く大譜表プレビュー", "音数が多い長尺曲の確認に"],
          demoTitle: "ClefAtelier 合成ピアノ練習曲 (高速プレビュー)",
        },
      },
      defaultTitlePrefix: "採譜トラック:",
      engineLabel: "解析方式:",
      localBackendErrorPrefix: "ローカル解析サーバーエラー:",
      localBackendErrorSuffix: "バックエンド (:8000) が起動しているか確認してください。",
    },
    waveform: {
      title: "オーディオ波形ビューア",
      toggleLoopTitle: "ループ再生を切り替え",
      playRealAudio: "元音源を再生",
      pauseRealAudio: "元音源を一時停止",
      volumeAriaLabel: "元音源の音量",
    },
    editor: {
      emptyTitle: "インタラクティブ楽譜 ＆ TAB アトリエ",
      emptyBodyPrefix: "上の",
      emptyBodyBtnName: "サンプル曲で試す",
      emptyBodySuffix: "をクリックするか、ギター／ピアノ音源（WAV / MP3 / FLAC / M4A）をドロップすると楽譜が表示されます。",
      scoreTitlePlaceholder: "曲名を入力...",
      arrangerPlaceholder: "編曲 / 演奏者を入力...",
      composerPlaceholder: "作曲者を入力...",
      notesCountSuffix: "音",
      pianoGrandStaffBadge: "🎹 88鍵 大譜表",
      pedalTooltip: "検出されたダンパーペダル (CC64) 区間数",
      harmonicsLabel: "ハーモニクス",
      harmonicsTooltip: "検出されたナチュラル・アーティフィシャルハーモニクス音数",
      repeatUnifiedLabel: "反復統一:",
      repeatMeasuresUnit: "小節圧縮",
      fretboardBtn: "指板",
      exportBtn: "書き出し",
      playMidi: "MIDI 再生",
      pauseMidi: "MIDI 一時停止",
      stopTooltip: "停止して先頭へ巻戻す",
      measurePrefix: "小節",
      dockDetailOn: "詳細ON",
      dockDetailOff: "詳細",
      tuningSettingLabel: "Tuning / 6弦設定:",
      dropDLabel: "Drop D (6弦=D)",
      repeatsLabel: "反復記号 (|: :|)",
      capoDetailedLabel: "Capo (カポ):",
      meterLabel: "拍子:",
      tempoScaleLabel: "倍率:",
      recalculatingLabel: "再計算中...",
      advisorRecommendedPrefix: "運指診断:",
      advisorRecommendedSuffix: "推奨",
      advisorOptimalPrefix: "現在の設定",
      advisorOptimalSuffix: "で最適運指",
      openStringRatioLabel: "開放弦率",
      applyRecommendedBtn: "💡 推奨設定を適用",
      pinnedCountPrefix: "📌 固定:",
      pinnedUnit: "音",
      clearPinsBtn: "全解除",
      dragWindowTitle: "ドラッグしてウィンドウ位置を移動",
      voiceLabel: "Voice",
      voiceMelodyHint: "主旋律",
      voiceAccompHint: "伴奏",
      pianoRightHand: "右手",
      pianoLeftHand: "左手",
      pinnedHereBadge: "📌 固定中",
      resetPosBtn: "位置リセット",
      chordPeersLabel: "和音内の音:",
      stringUnit: "弦",
      arpeggioPrefix: "波線",
      arpeggioToggleTitle: "選択中の和音の波線アルペジオを切り替える (OFF → ↑ → ↓)",
      tabFingeringMode: "運指変更 (音程キープ)",
      tabPitchMode: "音程修正 (誤検知訂正)",
      fingeringHelpPrefix: "音の高さ（",
      fingeringHelpSuffix: "）をキープしたまま、弾きやすい弦・フレットへ移動できます。",
      openStringTag: "開放",
      pinHereBtn: "📌 前後もこの周辺で再配置",
      unpinHereBtn: "📌 固定を解除",
      voiceToggleBtn: "Voice 1/2",
      pitchHelp: "音程の誤検知を訂正します（変更後すぐ新しい音を試聴できます）。",
      deleteNoteBtn: "この音符を削除 (Delete)",
      pianoSelectedPrefix: "選択中のピアノ音:",
      pianoDeleteBtn: "削除",
      revoiceRollbackError: "ライブ再ボイシングに失敗したため、直前の設定に戻しました。",
      defaultTrackName: "採譜ギタートラック",
      exportPrintPdf: "印刷 / PDF 楽譜",
      fretboardTitle: "リアルタイム 6弦ギター指板モニター",
      capoMountedSuffix: "装着",
      detectedChordsPrefix: "検出コード進行:",
      stringOpenHeader: "弦 / 開放",
      openFretLabel: "0 (開放)",
      advisorFallbackDropD:
        "6弦1〜2フレットの押弦が {lowCount} 箇所、低音D音が {dCount} 音あります。Drop D (6弦=D) にすると開放弦で自然に演奏できます。",
      advisorFallbackBalanced: "現在のチューニングで低音域の運指バランスは良好です。",
      advisorFallbackCapo:
        "Capo {capo} を装着すると 6弦1〜2フレットの押弦 ({lowCount} 箇所) が開放弦に置き換わり、ローポジションで弾きやすくなります。",
      advisorFallbackOpenRatio: "現在の Capo {capo} 設定で開放弦率 {openPct}% です。",
      noteTitlePlayable: "{pitch}: {str}{unit} {fret}F",
      noteTitleUnavailable: "{str}{unit}: 演奏範囲外",
      voiceToggleTitle: "声部 1 / 声部 2 を切り替え (V)",
      octaveDownTitle: "-12 半音 (-1 オクターブ)",
      semitoneDownTitle: "-1 半音 (ArrowDown)",
      semitoneUpTitle: "+1 半音 (ArrowUp)",
      octaveUpTitle: "+12 半音 (+1 オクターブ)",
      fretInputAriaLabel: "フレット番号",
    },
  },
  en: {
    header: {
      brandName: "ClefAtelier",
      subtitle: "Audio-to-Score & Interactive Arrangement Atelier",
      darkMode: "Dark Mode",
      lightMode: "Light Mode",
      switchToDarkTitle: "Switch to Dark Mode",
      switchToLightTitle: "Switch to Light Mode",
      waveformLabel: "Source Waveform",
      statusReady: "Ready to transcribe",
      statusTranscribing: "Transcribing…",
      languageMenuTitle: "Switch language (日本語 / English / Deutsch)",
    },
    uploader: {
      compactUploadedPrefix: "Track:",
      compactDemoLabel: "Demo Sample Ready",
      compactOptionsBtn: "Options",
      compactUploadNewBtn: "＋ Upload New Audio",
      audioIngestionReady: "Audio Ready",
      cancelledNoticeText: "Transcription cancelled.",
      cardTitle: "Upload Audio (Solo or Band Mix)",
      supportsFormats: "Supports WAV, MP3, FLAC, M4A",
      collapseBtn: "Collapse",
      durationLabel: "Length",
      readyToTranscribe: "Ready to transcribe",
      dropzoneHeadlinePrefix: "Drag & drop guitar/piano audio here, or",
      dropzoneSelectFile: "choose a file",
      dropzoneSubtext: "Opens transcription options on selection (Drop D & Capo remain adjustable afterward)",
      selectedConfigLabel: "Selected setup:",
      bandMixLabel: "Band Mix Separation",
      soloPlayLabel: "Solo Performance",
      changeSettingsBtn: "Edit Options",
      transcribingBtn: "Engraving sheet music…",
      transcribeSelectedBtn: "Transcribe Selected Audio",
      selectAudioToTranscribeBtn: "Choose Audio to Transcribe",
      openOptionsBtn: "Open Options",
      cancelBtn: "Cancel",
      tryDemoBtn: "Try Demo Track",
      tryDemoTitle: "Choose a demo track and preview Audio-to-Score options",
      elapsedPrefix: "Elapsed",
      etaPrefix: "Est. ~",
      modalDemoHeading: "Configure Demo Transcription Options",
      modalUploadHeading: "Configure Transcription Options",
      closeLabel: "Close",
      scoreTitleCreditsLabel: "Score Title & Credits",
      editableAfterBadge: "✨ Editable anytime",
      titlePlaceholder: "Enter score title...",
      composerLabel: "Composer (Optional)",
      composerPlaceholder: "e.g. F. Tárrega / J. S. Bach",
      arrangerLabel: "Arranger / Performer (Optional)",
      arrangerPlaceholder: "e.g. Solo Guitar Arr.",
      step1Instrument: "1. Select Instrument",
      step2PrecisionSpeed: "2. Choose Accuracy & Speed",
      step3SourceConfig: "3. Audio Source Configuration",
      stepTuningCapoDemo: "3. Tuning & Capo",
      stepTuningCapoUpload: "4. Tuning & Capo",
      sourceSoloTitle: "Solo Instrument (Recommended)",
      sourceSoloDesc: "Direct transcription for clean solo recordings without source-separation overhead.",
      sourceBandTitle: "Band / Accompaniment Mix (With Separation)",
      sourceBandDesc: "Isolates target instrument stems from vocals/drums before transcription (adds runtime).",
      tuningAdvisorHint:
        "Unsure? Leave Standard selected. After transcription, ClefAtelier scores Drop D and Capo positions by open-string ergonomics for 1-click re-voicing.",
      modalCancelBtn: "Cancel",
      startDemoBtn: "Transcribe Demo",
      startUploadBtn: "Start Transcription",
      jobSteps: {
        QUEUED: "Preparing audio...",
        SEPARATING: "Analyzing audio...",
        TRANSCRIBING: "Detecting notes & rhythm...",
        OPTIMIZING: "Optimizing fingering & engraving sheet music...",
        COMPLETED: "Transcription Complete & Ready!",
        FAILED: "Processing Error",
      },
      categories: {
        classical: { label: "Classical Guitar", subLabel: "Nylon String • Solo" },
        acoustic: { label: "Acoustic Guitar", subLabel: "Steel String • Folk" },
        electric: { label: "Electric Guitar", subLabel: "Clean / Overdrive" },
        piano: { label: "Piano (Grand Staff)", subLabel: "88 Keys • RH/LH" },
      },
      instruments: {
        classical_guitar: {
          label: "Classical Guitar — High Accuracy (DSP + Viterbi)",
          categoryLabel: "Classical Guitar",
          modeTitle: "High-Precision Mode (Recommended)",
          description:
            "Tuned for nylon-string polyphony: separates upper melody and bass voices while optimizing ergonomic fretboard shapes.",
          highlights: ["Strong on 2-voice & arpeggios", "Open strings & ergonomic span"],
          demoTitle: "ClefAtelier Synthetic Guitar Etude",
        },
        classical_guitar_fast: {
          label: "Classical Guitar — Fast Preview (DSP + Viterbi)",
          categoryLabel: "Classical Guitar",
          modeTitle: "Fast Preview Mode",
          description:
            "Lightweight pass roughly 2–3x faster—ideal for quick tempo checks, rough drafts, and long recordings.",
          highlights: ["Much shorter wait", "Great for long audio drafts"],
          demoTitle: "ClefAtelier Synthetic Guitar Etude (Fast Preview)",
        },
        acoustic_guitar: {
          label: "Acoustic Guitar — High Accuracy (DSP + Viterbi)",
          categoryLabel: "Acoustic Guitar",
          modeTitle: "High-Precision Mode (Recommended)",
          description:
            "Calibrated for steel-string fingerstyle and solo acoustic guitar, prioritizing accurate fretboard positions and chord clarity.",
          highlights: ["Fingerstyle & arpeggios", "Accurate fretboard fingering"],
          demoTitle: "ClefAtelier Synthetic Guitar Etude (Acoustic)",
        },
        acoustic_guitar_fast: {
          label: "Acoustic Guitar — Fast Preview (DSP + Viterbi)",
          categoryLabel: "Acoustic Guitar",
          modeTitle: "Fast Preview Mode",
          description:
            "Quick lightweight pass for sketching chord progressions, strumming rhythm, and comparing Capo slots.",
          highlights: ["Rapid structure overview", "Snappy turnaround"],
          demoTitle: "ClefAtelier Synthetic Guitar Etude (Acoustic Fast)",
        },
        electric_guitar: {
          label: "Electric Guitar — Clean / Drive (DSP + Viterbi)",
          categoryLabel: "Electric Guitar",
          modeTitle: "Electric Guitar Standard",
          description:
            "Balanced profile for clean lines, lead melodies, bends, and overdriven power chords.",
          highlights: ["Lead lines & bends", "Fast lightweight engine"],
          demoTitle: "ClefAtelier Synthetic Guitar Etude (Electric)",
        },
        piano: {
          label: "Piano (Grand Staff) — High Accuracy (DSP + 2-Hand DP)",
          categoryLabel: "Piano (Grand Staff)",
          modeTitle: "88-Key Grand Staff Precision (Recommended)",
          description:
            "Full 88-key polyphonic transcription with Right/Left-Hand voice separation via spatial dynamic programming.",
          highlights: ["Treble/Bass grand staff", "Chords & arpeggio runs"],
          demoTitle: "ClefAtelier Synthetic Piano Etude",
        },
        piano_fast: {
          label: "Piano (Grand Staff) — Fast Preview (DSP + 2-Hand DP)",
          categoryLabel: "Piano (Grand Staff)",
          modeTitle: "Piano Fast Preview",
          description:
            "Quick grand-staff sketch for catching melody contours and harmonic movement on longer piano pieces.",
          highlights: ["Instant grand-staff sketch", "Good for long recordings"],
          demoTitle: "ClefAtelier Synthetic Piano Etude (Fast)",
        },
      },
      defaultTitlePrefix: "Transcribed Track:",
      engineLabel: "Engine:",
      localBackendErrorPrefix: "Local backend error:",
      localBackendErrorSuffix: "Ensure the local backend is running on :8000.",
    },
    waveform: {
      title: "Audio Waveform Viewer",
      toggleLoopTitle: "Toggle Loop",
      playRealAudio: "Play Real Audio",
      pauseRealAudio: "Pause Real Audio",
      volumeAriaLabel: "Original audio volume",
    },
    editor: {
      emptyTitle: "Interactive Score & TAB Atelier",
      emptyBodyPrefix: "Click",
      emptyBodyBtnName: "Try Demo Track",
      emptyBodySuffix: "above or drop an audio file (WAV / MP3 / FLAC / M4A) to engrave sheet music and TAB.",
      scoreTitlePlaceholder: "Score Title...",
      arrangerPlaceholder: "Arranger / Performer...",
      composerPlaceholder: "Composer...",
      notesCountSuffix: "Notes",
      pianoGrandStaffBadge: "🎹 88-Key Grand Staff",
      pedalTooltip: "Detected damper pedal (CC64) intervals",
      harmonicsLabel: "Harmonics",
      harmonicsTooltip: "Detected natural and artificial harmonic notes",
      repeatUnifiedLabel: "Repeats unified:",
      repeatMeasuresUnit: "bars folded",
      fretboardBtn: "Fretboard",
      exportBtn: "Export",
      playMidi: "Play MIDI Score",
      pauseMidi: "Pause MIDI",
      stopTooltip: "Stop & rewind to start",
      measurePrefix: "Bar",
      dockDetailOn: "Details ON",
      dockDetailOff: "Details",
      tuningSettingLabel: "Tuning / 6th String:",
      dropDLabel: "Drop D (6th=D)",
      repeatsLabel: "Repeats (|: :|)",
      capoDetailedLabel: "Capo:",
      meterLabel: "Meter:",
      tempoScaleLabel: "Scale:",
      recalculatingLabel: "Recalculating...",
      advisorRecommendedPrefix: "Fingering Advisor:",
      advisorRecommendedSuffix: "recommended",
      advisorOptimalPrefix: "Current setup",
      advisorOptimalSuffix: "is optimal",
      openStringRatioLabel: "Open ratio",
      applyRecommendedBtn: "💡 Apply Recommended",
      pinnedCountPrefix: "📌 Pinned:",
      pinnedUnit: "notes",
      clearPinsBtn: "Clear All",
      dragWindowTitle: "Drag to move editor window",
      voiceLabel: "Voice",
      voiceMelodyHint: "Melody",
      voiceAccompHint: "Bass/Accomp",
      pianoRightHand: "Right Hand",
      pianoLeftHand: "Left Hand",
      pinnedHereBadge: "📌 Pinned",
      resetPosBtn: "Reset pos",
      chordPeersLabel: "Chord notes:",
      stringUnit: "S",
      arpeggioPrefix: "Roll",
      arpeggioToggleTitle: "Cycle chord roll arpeggio (OFF → ↑ → ↓)",
      tabFingeringMode: "Fingering (Keep Pitch)",
      tabPitchMode: "Pitch Fix (Correct Note)",
      fingeringHelpPrefix: "Move pitch (",
      fingeringHelpSuffix: ") to any playable string/fret while keeping the exact pitch.",
      openStringTag: "Open",
      pinHereBtn: "📌 Re-optimize Neighbors Here",
      unpinHereBtn: "📌 Unpin Anchor",
      voiceToggleBtn: "Voice 1/2",
      pitchHelp: "Correct misdetected note pitch (+ immediate audio preview).",
      deleteNoteBtn: "Delete Note (Del)",
      pianoSelectedPrefix: "Selected Piano Note:",
      pianoDeleteBtn: "Delete",
      revoiceRollbackError: "Live re-voicing failed; reverted to previous tuning and capo.",
      defaultTrackName: "Transcribed Guitar Track",
      exportPrintPdf: "Print / PDF Sheet",
      fretboardTitle: "Real-Time 6-String Guitar Fretboard",
      capoMountedSuffix: "mounted",
      detectedChordsPrefix: "Detected chords:",
      stringOpenHeader: "Str / Open",
      openFretLabel: "0 (Open)",
      advisorFallbackDropD:
        "Found {lowCount} low-fret notes on string 6 and {dCount} low D notes. Drop D (6th=D) lets you play them naturally on open strings.",
      advisorFallbackBalanced: "Low-register fingering balance is already comfortable in the current tuning.",
      advisorFallbackCapo:
        "Using Capo {capo} replaces {lowCount} low-fret notes on string 6 with open strings for easier low-position playability.",
      advisorFallbackOpenRatio: "Current Capo {capo} setting yields {openPct}% open strings.",
      noteTitlePlayable: "{pitch}: String {str}, Fret {fret}",
      noteTitleUnavailable: "String {str}: Out of range",
      voiceToggleTitle: "Toggle Voice 1 / Voice 2 (V)",
      octaveDownTitle: "-12 semitones (-1 octave)",
      semitoneDownTitle: "-1 semitone (ArrowDown)",
      semitoneUpTitle: "+1 semitone (ArrowUp)",
      octaveUpTitle: "+12 semitones (+1 octave)",
      fretInputAriaLabel: "Fret number",
    },
  },
  de: {
    header: {
      brandName: "ClefAtelier",
      subtitle: "Audio-zu-Noten & Interaktives Fingersatz-Atelier",
      darkMode: "Dunkelmodus",
      lightMode: "Hellmodus",
      switchToDarkTitle: "Zum Dunkelmodus wechseln",
      switchToLightTitle: "Zum Hellmodus wechseln",
      waveformLabel: "Audio-Wellenform",
      statusReady: "Bereit zur Transkription",
      statusTranscribing: "Wird transkribiert…",
      languageMenuTitle: "Sprache wechseln (日本語 / English / Deutsch)",
    },
    uploader: {
      compactUploadedPrefix: "Audio:",
      compactDemoLabel: "Demo-Titel geladen",
      compactOptionsBtn: "Optionen",
      compactUploadNewBtn: "＋ Neues Audio laden",
      audioIngestionReady: "Audio bereit",
      cancelledNoticeText: "Transkription abgebrochen.",
      cardTitle: "Audio hochladen (Solo oder Band-Mix)",
      supportsFormats: "Unterstützt WAV, MP3, FLAC, M4A",
      collapseBtn: "Einklappen",
      durationLabel: "Dauer",
      readyToTranscribe: "Bereit zur Transkription",
      dropzoneHeadlinePrefix: "Gitarren-/Klavier-Audio hierher ziehen oder",
      dropzoneSelectFile: "Datei auswählen",
      dropzoneSubtext: "Öffnet die Transkriptions-Optionen (Drop D & Kapodaster bleiben nachträglich anpassbar)",
      selectedConfigLabel: "Aktuelle Auswahl:",
      bandMixLabel: "Mit Quellentrennung",
      soloPlayLabel: "Solo-Aufnahme",
      changeSettingsBtn: "Ändern",
      transcribingBtn: "Notenblatt wird erstellt…",
      transcribeSelectedBtn: "Ausgewähltes Audio transkribieren",
      selectAudioToTranscribeBtn: "Audiodatei wählen & transkribieren",
      openOptionsBtn: "Optionen öffnen",
      cancelBtn: "Abbrechen",
      tryDemoBtn: "Demo testen",
      tryDemoTitle: "Demo-Stück wählen und Audio-zu-Noten-Optionen testen",
      elapsedPrefix: "Laufzeit",
      etaPrefix: "Ca. ~",
      modalDemoHeading: "Demo-Transkriptionsoptionen",
      modalUploadHeading: "Transkriptionsoptionen festlegen",
      closeLabel: "Schließen",
      scoreTitleCreditsLabel: "Notentitel & Credits",
      editableAfterBadge: "✨ Jederzeit änderbar",
      titlePlaceholder: "Titel eingeben...",
      composerLabel: "Komponist (Optional)",
      composerPlaceholder: "z. B. F. Tárrega / J. S. Bach",
      arrangerLabel: "Arrangeur / Interpret (Optional)",
      arrangerPlaceholder: "z. B. Solo Guitar Arr.",
      step1Instrument: "1. Instrument wählen",
      step2PrecisionSpeed: "2. Genauigkeit & Geschwindigkeit",
      step3SourceConfig: "3. Aufnahme-Konfiguration",
      stepTuningCapoDemo: "3. Stimmung & Kapodaster",
      stepTuningCapoUpload: "4. Stimmung & Kapodaster",
      sourceSoloTitle: "Solo-Instrument (Empfohlen)",
      sourceSoloDesc: "Direkte Transkription für saubere Solo-Aufnahmen ohne Quellentrennung.",
      sourceBandTitle: "Band- / Begleitmix (Mit Trennung)",
      sourceBandDesc: "Isoliert das Zielinstrument vor der Notenerkennung (zusätzliche Laufzeit).",
      tuningAdvisorHint:
        "Unsicher? Standard beibehalten. Danach bewertet ClefAtelier Drop D und Kapodaster anhand offener Saiten für Ein-Klick-Anpassung.",
      modalCancelBtn: "Abbrechen",
      startDemoBtn: "Demo jetzt transkribieren",
      startUploadBtn: "Transkription starten",
      jobSteps: {
        QUEUED: "Audio wird vorbereitet…",
        SEPARATING: "Audio wird analysiert…",
        TRANSCRIBING: "Töne & Rhythmus werden erkannt…",
        OPTIMIZING: "Fingersatz wird optimiert & Notenblatt erstellt…",
        COMPLETED: "Notenblatt ist fertig!",
        FAILED: "Verarbeitungsfehler",
      },
      categories: {
        classical: { label: "Konzertgitarre", subLabel: "Nylonsaiten • Solo" },
        acoustic: { label: "Akustikgitarre", subLabel: "Stahlsaiten • Folk" },
        electric: { label: "E-Gitarre", subLabel: "Clean / Overdrive" },
        piano: { label: "Klavier (Akkolade)", subLabel: "88 Tasten • RH/LH" },
      },
      instruments: {
        classical_guitar: {
          label: "Konzertgitarre — Hohe Präzision (DSP + Viterbi)",
          categoryLabel: "Konzertgitarre",
          modeTitle: "Präzisionsmodus (Empfohlen)",
          description:
            "Spezialisiert auf Konzertgitarre: mehrstimmige Stimmführung, Arpeggien und präzise Griffbrett-Lagen.",
          highlights: ["Stark bei 2 Stimmen & Arpeggien", "Leersaiten & komfortable Spanne"],
          demoTitle: "ClefAtelier Synthetische Gitarren-Etüde",
        },
        classical_guitar_fast: {
          label: "Konzertgitarre — Schnelle Vorschau (DSP + Viterbi)",
          categoryLabel: "Konzertgitarre",
          modeTitle: "Schnellvorschau-Modus",
          description:
            "2–3× schnelleres Leichtgewichtsprofil für rasche Tempo-Checks und erste Entwürfe längerer Stücke.",
          highlights: ["Deutlich kürzere Wartezeit", "Ideal für lange Entwürfe"],
          demoTitle: "ClefAtelier Synthetische Gitarren-Etüde (Vorschau)",
        },
        acoustic_guitar: {
          label: "Akustikgitarre — Hohe Präzision (DSP + Viterbi)",
          categoryLabel: "Akustikgitarre",
          modeTitle: "Präzisionsmodus (Empfohlen)",
          description:
            "Abgestimmt auf Stahlsaiten-Fingerstyle mit präzisem Griffbrett-Fingersatz und Akkordstruktur.",
          highlights: ["Fingerstyle & Arpeggien", "Präziser Griffbrett-Fingersatz"],
          demoTitle: "ClefAtelier Synthetische Gitarren-Etüde (Akustik)",
        },
        acoustic_guitar_fast: {
          label: "Akustikgitarre — Schnelle Vorschau (DSP + Viterbi)",
          categoryLabel: "Akustikgitarre",
          modeTitle: "Schnellvorschau-Modus",
          description:
            "Schnelles Profil zum Skizzieren von Akkordfolgen, Rhythmus und zum Testen von Kapodaster-Positionen.",
          highlights: ["Schneller Gesamtüberblick", "Flotte Reaktion"],
          demoTitle: "ClefAtelier Synthetische Gitarren-Etüde (Akustik Schnell)",
        },
        electric_guitar: {
          label: "E-Gitarre — Clean / Drive (DSP + Viterbi)",
          categoryLabel: "E-Gitarre",
          modeTitle: "E-Gitarre Standardmodus",
          description:
            "Ausgewogenes Profil für cleane Linien, Lead-Melodien, Bendings und Powerchords.",
          highlights: ["Lead-Linien & Bendings", "Schnelle Berechnung"],
          demoTitle: "ClefAtelier Synthetische Gitarren-Etüde (E-Gitarre)",
        },
        piano: {
          label: "Klavier (Akkolade) — Hohe Präzision (DSP + 2-Hand DP)",
          categoryLabel: "Klavier (Akkolade)",
          modeTitle: "88-Tasten-Präzision (Empfohlen)",
          description:
            "Hochauflösende 88-Tasten-Transkription mit dynamischer Aufteilung auf rechte und linke Hand.",
          highlights: ["Violin-/Bassschlüssel-System", "Akkorde & Arpeggio-Läufe"],
          demoTitle: "ClefAtelier Synthetische Klavier-Etüde",
        },
        piano_fast: {
          label: "Klavier (Akkolade) — Schnelle Vorschau (DSP + 2-Hand DP)",
          categoryLabel: "Klavier (Akkolade)",
          modeTitle: "Klavier Schnellvorschau",
          description:
            "Schnelle Akkoladen-Skizze für Melodieverlauf und Harmonik bei längeren Klavierstücken.",
          highlights: ["Sofortige Akkoladen-Skizze", "Für längere Aufnahmen"],
          demoTitle: "ClefAtelier Synthetische Klavier-Etüde (Vorschau)",
        },
      },
      defaultTitlePrefix: "Transkribiert:",
      engineLabel: "Engine:",
      localBackendErrorPrefix: "Lokaler Serverfehler:",
      localBackendErrorSuffix: "Bitte prüfen, ob das lokale Backend auf :8000 läuft.",
    },
    waveform: {
      title: "Audio-Wellenform-Ansicht",
      toggleLoopTitle: "Schleife umschalten",
      playRealAudio: "Original-Audio abspielen",
      pauseRealAudio: "Original-Audio pausieren",
      volumeAriaLabel: "Original-Audiolautstärke",
    },
    editor: {
      emptyTitle: "Interaktives Noten- & TAB-Atelier",
      emptyBodyPrefix: "Klicken Sie oben auf",
      emptyBodyBtnName: "Demo testen",
      emptyBodySuffix: "oder ziehen Sie eine Audiodatei (WAV / MP3 / FLAC / M4A) hierher, um Noten und TAB zu erzeugen.",
      scoreTitlePlaceholder: "Titel eingeben...",
      arrangerPlaceholder: "Arrangeur / Interpret...",
      composerPlaceholder: "Komponist...",
      notesCountSuffix: "Noten",
      pianoGrandStaffBadge: "🎹 88-Tasten-Akkolade",
      pedalTooltip: "Erkannte Haltepedal-Intervalle (CC64)",
      harmonicsLabel: "Flageoletts",
      harmonicsTooltip: "Erkannte natürliche und künstliche Flageoletttöne",
      repeatUnifiedLabel: "Wiederholungen:",
      repeatMeasuresUnit: "Takte gekürzt",
      fretboardBtn: "Griffbrett",
      exportBtn: "Export",
      playMidi: "MIDI abspielen",
      pauseMidi: "MIDI pausieren",
      stopTooltip: "Stopp & zum Anfang",
      measurePrefix: "Takt",
      dockDetailOn: "Details AN",
      dockDetailOff: "Details",
      tuningSettingLabel: "Stimmung / 6. Saite:",
      dropDLabel: "Drop D (6.=D)",
      repeatsLabel: "Wiederholung (|: :|)",
      capoDetailedLabel: "Kapodaster:",
      meterLabel: "Taktart:",
      tempoScaleLabel: "Faktor:",
      recalculatingLabel: "Berechnet neu...",
      advisorRecommendedPrefix: "Fingersatz-Empfehlung:",
      advisorRecommendedSuffix: "empfohlen",
      advisorOptimalPrefix: "Aktuell",
      advisorOptimalSuffix: "ist optimal",
      openStringRatioLabel: "Leersaiten",
      applyRecommendedBtn: "💡 Empfehlung anwenden",
      pinnedCountPrefix: "📌 Fixiert:",
      pinnedUnit: "Noten",
      clearPinsBtn: "Alle lösen",
      dragWindowTitle: "Ziehen, um Editorfenster zu verschieben",
      voiceLabel: "Stimme",
      voiceMelodyHint: "Melodie",
      voiceAccompHint: "Begleitung",
      pianoRightHand: "Rechte Hand",
      pianoLeftHand: "Linke Hand",
      pinnedHereBadge: "📌 Fixiert",
      resetPosBtn: "Pos. zurücksetzen",
      chordPeersLabel: "Akkordtöne:",
      stringUnit: "S",
      arpeggioPrefix: "Welle",
      arpeggioToggleTitle: "Akkord-Arpeggio umschalten (AUS → ↑ → ↓)",
      tabFingeringMode: "Fingersatz (Tonhöhe fix)",
      tabPitchMode: "Tonhöhe korrigieren",
      fingeringHelpPrefix: "Tonhöhe (",
      fingeringHelpSuffix: ") beibehalten und auf eine andere Saite/Bund-Position legen.",
      openStringTag: "Leer",
      pinHereBtn: "📌 Nachbarn um Position optimieren",
      unpinHereBtn: "📌 Fixierung lösen",
      voiceToggleBtn: "Stimme 1/2",
      pitchHelp: "Erkannte Tonhöhe korrigieren (mit direkter Klangvorschau).",
      deleteNoteBtn: "Note löschen (Entf)",
      pianoSelectedPrefix: "Gewählter Klavierton:",
      pianoDeleteBtn: "Löschen",
      revoiceRollbackError: "Live-Umstimmung fehlgeschlagen; vorherige Einstellung wiederhergestellt.",
      defaultTrackName: "Transkribierte Gitarrenspur",
      exportPrintPdf: "Drucken / PDF-Noten",
      fretboardTitle: "Echtzeit-6-Saiten-Griffbrett",
      capoMountedSuffix: "gesetzt",
      detectedChordsPrefix: "Erkannte Akkorde:",
      stringOpenHeader: "Saite / Leer",
      openFretLabel: "0 (Leer)",
      advisorFallbackDropD:
        "{lowCount} tiefe Griffe auf Saite 6 und {dCount} tiefe D-Töne erkannt. Mit Drop D (6.=D) klingen sie natürlich als Leersaite.",
      advisorFallbackBalanced: "Die Griffbalance im Bassbereich ist in der aktuellen Stimmung bereits ausgewogen.",
      advisorFallbackCapo:
        "Mit Kapo {capo} werden {lowCount} tiefe Griffe auf Saite 6 durch Leersaiten ersetzt.",
      advisorFallbackOpenRatio: "Aktuelle Einstellung (Kapo {capo}) erreicht {openPct}% Leersaiten.",
      noteTitlePlayable: "{pitch}: Saite {str}, Bund {fret}",
      noteTitleUnavailable: "Saite {str}: Nicht spielbar",
      voiceToggleTitle: "Stimme 1 / Stimme 2 umschalten (V)",
      octaveDownTitle: "-12 Halbtöne (-1 Oktave)",
      semitoneDownTitle: "-1 Halbton (ArrowDown)",
      semitoneUpTitle: "+1 Halbton (ArrowUp)",
      octaveUpTitle: "+12 Halbtöne (+1 Oktave)",
      fretInputAriaLabel: "Bundnummer",
    },
  },
};
