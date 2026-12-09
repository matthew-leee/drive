import {
  DEFAULT_NON_OFFICIAL_DISCLAIMER,
  type BilingualText,
  type CameraMode,
  type ExamMode,
  type ExamResultState,
  type FaultSectionId,
} from '@hk-drive/contracts';
import type { PartBSpawnPresetId } from '@hk-drive/world-hk/spec';

// zhHK copy follows HK TD 553 terms and the hk-td lexicon rules in src/lexicon.ts of rule-packs/hk-td.

export type AppLocale = 'zhHK' | 'en';

type TextRecord<K extends string> = Readonly<Record<K, BilingualText>>;

type ExamResultCopy = {
  readonly badge: BilingualText;
  readonly summary: BilingualText;
};

export function pickText(text: BilingualText, locale: AppLocale): string {
  return text[locale];
}

/**
 * Dotted paths into HK_UI_DICTIONARY whose zhHK text is colloquial HK Cantonese (口語).
 * Automated lexicon checks apply the colloquial rules to exactly these entries.
 */
export const COLLOQUIAL_DICTIONARY_PATHS: readonly string[] = [
  'stationHints.free_yard',
  'stationHints.s_park',
  'stationHints.l_park',
  'stationHints.three_point',
  'stationHints.slope_start',
  'stationHints.full_part_b',
  'examResults.COMBINED_PASS.summary',
  'examResults.PART_B_PASS_PART_C_FAIL.summary',
  'examResults.PART_B_FAIL_PART_C_PASS.summary',
  'examResults.COMBINED_FAIL.summary',
  'examResults.PART_B_PASS.summary',
  'examResults.PART_B_FAIL.summary',
  'examResults.PART_C_PASS.summary',
  'examResults.PART_C_FAIL.summary',
  'microDrill.passToast',
  'microDrill.failToast',
  'microDrill.readyToast',
  'yellowSheet.noFaultsInPart',
  'portraitGuard.subtitle',
  'portraitGuard.dragTip',
  'coachSteps.parkReleaseHb',
  'coachSteps.parkShiftR',
  'coachSteps.parkSignalLeft',
  'coachSteps.parkReverseSteady',
  'coachSteps.threePointReleaseHb',
  'coachSteps.threePointForward',
  'coachSteps.threePointReverse',
  'coachSteps.slopeManualHb',
  'coachSteps.slopeManualDrive',
  'coachSteps.slopeAutoHb',
  'coachSteps.slopeAutoDrive',
  'coachSteps.freeYardHb',
  'coachSteps.freeYardDrive',
  'coachSteps.completedStep',
];

export const HK_UI_DICTIONARY = {
  brandTitle: {
    zhHK: '香港 3D 駕駛考試模擬器',
    en: 'HK 3D Driving Exam Simulator',
  },
  localeNames: {
    zhHK: '繁體粵語',
    en: 'EN',
  } as const satisfies Readonly<Record<AppLocale, string>>,
  disclaimer: DEFAULT_NON_OFFICIAL_DISCLAIMER,
  topbar: {
    customise: { zhHK: '自訂', en: 'Customise' },
    guided: { zhHK: '教學輔助', en: 'Guided' },
    yellowSheet: { zhHK: '黃紙', en: 'Yellow Sheet' },
    retry: { zhHK: '即時重試', en: 'Retry' },
    setup: { zhHK: '設定', en: 'Setup' },
    finishExam: { zhHK: '完成考試', en: 'Finish Exam' },
    passBadge: { zhHK: '及格', en: 'PASS' },
    failBadge: { zhHK: '不及格', en: 'FAIL' },
    inProgressBadge: { zhHK: '進行中', en: 'IN PROGRESS' },
    minorShort: { zhHK: '小剔', en: 'Minor' },
    seriousShort: { zhHK: '大剔', en: 'Serious' },
    faultsLabel: { zhHK: '錯誤', en: 'Faults' },
  },
  setup: {
    vehicle: { zhHK: '車輛', en: 'Vehicle' },
    spawn: { zhHK: '起點位置', en: 'Spawn Point' },
    examMode: { zhHK: '考試模式', en: 'Exam Mode' },
    camera: { zhHK: '鏡頭視角', en: 'Camera' },
    steeringMode: { zhHK: '操控方式', en: 'Steering Mode' },
    audio: { zhHK: '聲音', en: 'Audio' },
    mute: { zhHK: '靜音', en: 'Mute' },
    unmute: { zhHK: '取消靜音', en: 'Unmute' },
    perfHud: { zhHK: '效能顯示', en: 'Perf HUD' },
    showPerf: { zhHK: '顯示效能', en: 'Show Perf' },
    hidePerf: { zhHK: '隱藏效能', en: 'Hide Perf' },
    customiseHud: { zhHK: '介面自訂', en: 'Customise HUD' },
    customiseHudBtn: { zhHK: '自訂介面', en: 'Customise' },
    guidedOverlays: { zhHK: '教學輔助畫面', en: 'Guided Overlays' },
    language: { zhHK: '語言', en: 'Language' },
    modalTitle: { zhHK: '模擬器設定', en: 'Simulator Setup' },
    pausedBadge: { zhHK: '模擬已暫停', en: 'PAUSED' },
    resumeBtn: { zhHK: '繼續駕駛', en: 'Resume Driving' },
    tabVehicle: { zhHK: '車輛', en: 'Vehicle' },
    tabPractice: { zhHK: '練習', en: 'Practice' },
    tabControls: { zhHK: '操控', en: 'Controls' },
    touchHud: { zhHK: '觸控介面', en: 'Touch HUD' },
    touchHudAuto: { zhHK: '自動', en: 'Auto' },
    touchHudShow: { zhHK: '顯示', en: 'Show' },
    touchHudHide: { zhHK: '隱藏', en: 'Hide' },
    transmissionAuto: { zhHK: '自動波', en: 'Auto' },
    transmissionManual: { zhHK: '棍波', en: 'Manual' },
    turningCircle: { zhHK: '迴轉直徑', en: 'Turning Circle' },
  },
  portraitGuard: {
    title: { zhHK: '請橫向握持手機', en: 'Rotate to Landscape' },
    subtitle: {
      zhHK: '打橫部手機嚟揸，三塊駕駛鏡同車位白線都會睇得清清楚楚，操作順手啲！',
      en: 'Rotate your phone to landscape for a clear view of all three mirrors, bay markings, and comfortable controls.',
    },
    dragTip: {
      zhHK: '喺畫面左右拖動可以望實物 3D 側鏡同盲點，唔使靠按鈕㗎！',
      en: 'Drag left or right on the cockpit view to look directly at the real 3D side mirrors and blind spots.',
    },
    continuePortrait: { zhHK: '繼續直向模式', en: 'Continue in Portrait' },
  },
  desktopHud: {
    dragKey: { zhHK: '拖動', en: 'Drag' },
    dragLook: { zhHK: '望鏡', en: 'Look' },
    gasBrake: { zhHK: '油門／腳掣', en: 'Gas / Brake' },
    steer: { zhHK: '扭軚', en: 'Steer' },
    handbrakeShort: { zhHK: '手掣', en: 'HB' },
    gearShort: { zhHK: '波檔', en: 'Gear' },
    clutchShort: { zhHK: '極力子', en: 'Clutch' },
    glanceShort: { zhHK: '盲點', en: 'Glance' },
    signalShort: { zhHK: '打燈', en: 'Signal' },
    biteZoneShort: { zhHK: '咬合點', en: 'Bite' },
  },
  coachSteps: {
    parkReleaseHb: {
      zhHK: '先鬆手掣 → 入 R 波 → 打左燈 → 喺畫面拖左望左鏡！',
      en: 'Release HB → Shift R → Signal left → Drag left to check left mirror',
    },
    parkShiftR: {
      zhHK: '入 R 波準備倒車，記得打左燈先至郁車！',
      en: 'Shift into R to reverse and engage your left turn signal before moving',
    },
    parkSignalLeft: {
      zhHK: '打左燈 → 喺畫面拖左望實物左鏡同白線！',
      en: 'Signal left → Drag the cockpit view left to watch the 3D wing mirror & bay line',
    },
    parkReverseSteady: {
      zhHK: '慢踩油門倒車，喺畫面拖左望左鏡對準白線，一次過泊好佢！',
      en: 'Feather throttle slowly, drag left to track the white line, and park in one attempt',
    },
    threePointReleaseHb: {
      zhHK: '先鬆手掣 → 入行車波 → 打右燈 → 喺畫面拖動望清左右盲點！',
      en: 'Release HB → Engage drive gear → Signal right → Drag view to check blind spots',
    },
    threePointForward: {
      zhHK: '窄路掉頭用三手軚（兩前一後），每次轉向前都係要先打燈同望盲點！',
      en: 'Use a 3-point turn (2 forward, 1 reverse) — signal and check blind spots before each turn',
    },
    threePointReverse: {
      zhHK: '倒後嗰陣望清後面圍欄同石壆，千祈唔好原地扭死軚！',
      en: 'Watch the rear railings and kerb while reversing — avoid dry steering while stopped',
    },
    slopeManualHb: {
      zhHK: '入 1 波 → 慢放極力子去到咬合點（0.25–0.65）→ 輕加油先至鬆手掣！',
      en: 'Shift 1st → Ease clutch into bite zone (0.25–0.65) → Light gas, then release HB',
    },
    slopeManualDrive: {
      zhHK: '穩住極力子同油門上斜，千祈唔好溜後超過半米！',
      en: 'Hold steady clutch and throttle up the 15% slope — keep rollback under 0.5 m',
    },
    slopeAutoHb: {
      zhHK: '入 D 波 → 輕踩油門感覺架車拉緊 → 先至鬆手掣慢慢上斜！',
      en: 'Shift D → Light throttle until the car holds → Release HB smoothly up the slope',
    },
    slopeAutoDrive: {
      zhHK: '平穩踩油門上斜，千祈唔好溜後超過半米！',
      en: 'Apply steady throttle up the 15% slope — avoid rolling back past 0.5 m',
    },
    freeYardHb: {
      zhHK: '鬆手掣 → 入波起步 → 喺畫面左右拖動可以望左鏡同右鏡！',
      en: 'Release HB → Select gear → Drag left/right on the view to check side mirrors',
    },
    freeYardDrive: {
      zhHK: '慢慢熟習軚盤同腳掣手感，或者開設定揀個乙部項目嚟特訓！',
      en: 'Get comfortable with steering & pedals, or open Setup (⚙) to pick a Part B drill',
    },
    completedStep: {
      zhHK: '今個項目完成咗喇！可以開黃紙睇報告，或者試下個項目。',
      en: 'Drill complete! Open Yellow Sheet to review or jump straight to the next station.',
    },
  },
  examModes: {
    guided: { zhHK: '教學模式', en: 'Guided Lessons' },
    micro_drill: { zhHK: '特訓模式', en: 'Micro-Drill' },
    mock_part_b: { zhHK: '模擬乙部試', en: 'Mock Part B' },
    mock_part_c: { zhHK: '模擬丙部試', en: 'Mock Part C' },
    mock_combined: { zhHK: '模擬合併試', en: 'Mock Combined Test' },
    free_drive: { zhHK: '自由駕駛', en: 'Free Drive' },
  } as const satisfies TextRecord<ExamMode>,
  stations: {
    free_yard: { zhHK: '乙部自由場地', en: 'Free Yard' },
    s_park: { zhHK: '泊S位', en: 'S-Bay Park' },
    l_park: { zhHK: '泊L位', en: 'L-Bay Park' },
    three_point: { zhHK: '窄路掉頭', en: 'Narrow-Road Turn' },
    slope_start: { zhHK: '15%斜路起步', en: '15% Slope Start' },
    full_part_b: { zhHK: '乙部全套', en: 'Full Part B' },
  } as const satisfies TextRecord<PartBSpawnPresetId | 'full_part_b'>,
  stationHints: {
    free_yard: {
      zhHK: '想點練都得，先熟悉吓軚盤、極力子同腳掣嘅手感，慢慢嚟，唔使急！',
      en: 'Practise freely. Get a feel for the steering wheel, clutch and brake first, and take your time.',
    },
    s_park: {
      zhHK: '泊S位要一次過倒入指定車位。成個泊位過程，架車任何部分同附喺架車上面嘅嘢都唔可以掂到膠筒、石壆或者其他物體。泊好之後，揸私家車嘅話，成部車都要喺車位入面，車身任何部分都唔可以騎過白線或者石壆，車輪都唔可以掂到白線或者石壆。揸輕型貨車嘅話，車身最尾嗰一截要完全落喺黃色一米區入面，車身兩邊都唔可以騎過白線或者石壆。',
      en: 'Reverse into the designated S-bay in one go. Throughout the manoeuvre, no part of the vehicle or any of its attachments may touch the cones, kerb or any other object. Once parked, a private car must be wholly within the bay: no part of its body may overhang a white line or the kerb, and its wheels must not touch either. In a light goods vehicle, the rearmost portion of the body must be fully within the 1 m yellow stopping area, with neither side of the body overhanging a white line or the kerb.',
    },
    l_park: {
      zhHK: '泊L位都係一次過倒，倒後鏡同側鏡都要望清楚先至郁，唔好撞石壆。',
      en: 'Reverse into the L-bay in one attempt. Check the rear-view and side mirrors before each move, and keep clear of the kerb.',
    },
    three_point: {
      zhHK: '窄路掉頭要用三手軚，兩前一後，每次轉方向之前都要睇清楚交通、打燈，唔好撞到圍欄或者石壆。',
      en: 'Narrow-road turn: use a three-point turn (two forward, one reverse). Check traffic and signal before every change of direction, and keep clear of fences and kerbs.',
    },
    slope_start: {
      zhHK: '15%斜路起步，溜後 0.05 米或以下唔計；超過 0.05 米但係唔夠半米就係小剔，溜到半米或者以上就係大剔，乙部即刻肥佬！（呢啲門檻係本軟件自訂，唔係運輸署公布嘅數值。）',
      en: '15% slope start: rolling back 0.05 m or less is ignored. Rolling back more than 0.05 m but less than half a metre is a minor fault. Rolling back half a metre or more is a serious fault and means you fail Part B immediately. (These thresholds are set by this simulator, not published TD values.)',
    },
    full_part_b: {
      zhHK: '由頭行到尾，泊位、掉頭、斜路起步一齊一次過練晒，當係真考咁樣揸！',
      en: 'Run the whole of Part B from start to finish: bay parking, turnabout and slope start in one session, just like the real test.',
    },
  } as const satisfies TextRecord<PartBSpawnPresetId | 'full_part_b'>,
  cameras: {
    cockpit: { zhHK: '駕駛席視角', en: 'Cockpit' },
    topDown: { zhHK: '俯瞰視角', en: 'Top-Down' },
    chase: { zhHK: '尾隨視角', en: 'Chase' },
  } as const satisfies TextRecord<CameraMode>,
  steeringModes: {
    wheel: { zhHK: '虛擬軚盤', en: 'Wheel' },
    gyro: { zhHK: '陀螺儀傾斜', en: 'Gyro Tilt' },
    buttons: { zhHK: '左右掣', en: 'Buttons' },
  } as const satisfies TextRecord<'wheel' | 'gyro' | 'buttons'>,
  hud: {
    speedUnit: { zhHK: '公里／小時', en: 'km/h' },
    brake: { zhHK: '腳掣', en: 'Brake' },
    throttle: { zhHK: '油門', en: 'Throttle' },
    clutch: { zhHK: '極力子', en: 'Clutch' },
    handbrake: { zhHK: '手掣', en: 'Handbrake' },
    starter: { zhHK: '打火掣', en: 'Starter' },
    glanceLeft: { zhHK: '擰左', en: 'Glance Left' },
    glanceRight: { zhHK: '擰右', en: 'Glance Right' },
    glanceHint: {
      zhHK: '擰頭望盲點（掃動畫面或按掣）',
      en: 'Blind-spot glance (swipe the view or tap a button)',
    },
    gyroTilt: { zhHK: '陀螺儀傾斜', en: 'Gyro Tilt' },
    recalibrate: { zhHK: '重新校準', en: 'Recalibrate' },
    stallBadge: { zhHK: '死火', en: 'STALL' },
    hbBadge: { zhHK: '手掣', en: 'HB' },
    customiserSelectHint: {
      zhHK: '請選取儀表元件，以調整位置、比例及透明度',
      en: 'Select a gauge to adjust its position, scale and opacity.',
    },
    customiserSelected: { zhHK: '已選取', en: 'Selected' },
    customiserScale: { zhHK: '比例', en: 'Scale' },
    customiserOpacity: { zhHK: '透明度', en: 'Opacity' },
    reset: { zhHK: '重設', en: 'Reset' },
    done: { zhHK: '完成', en: 'Done' },
    soakIdle: { zhHK: '十分鐘熱負荷測試：待機中', en: '10-min Thermal Soak: idle' },
    startSoak: { zhHK: '開始十分鐘測試', en: 'Start 10m Soak' },
    stopSoak: { zhHK: '停止測試', en: 'Stop Soak' },
    exportJson: { zhHK: '匯出 JSON', en: 'Export JSON' },
  },
  yellowSheet: {
    title: { zhHK: '黃紙：駕駛考試表格（TD 553）', en: 'Yellow Sheet: Driving Test Form (TD 553)' },
    subtitle: {
      zhHK: '模擬記錄，並非官方成績',
      en: 'Simulated record, not an official result',
    },
    candidateVehicle: { zhHK: '考試車輛', en: 'Test vehicle' },
    examModeLabel: { zhHK: '考試模式', en: 'Exam mode' },
    durationLabel: { zhHK: '所用時間', en: 'Duration' },
    partBTitle: { zhHK: '乙部試（中期試）', en: 'Part B (Intermediate Test)' },
    partCTitle: { zhHK: '丙部試（路試）', en: 'Part C (Road Test)' },
    codeColumn: { zhHK: '編號', en: 'Code' },
    itemColumn: { zhHK: '項目', en: 'Item' },
    minorColumn: { zhHK: '輕微（小剔）', en: 'Minor' },
    seriousColumn: { zhHK: '嚴重（大剔）', en: 'Serious' },
    summaryMinor: { zhHK: '輕微錯誤總數', en: 'Total minor faults' },
    summarySerious: { zhHK: '嚴重錯誤總數', en: 'Total serious faults' },
    escalatedBadge: {
      zhHK: '同一項目三次或以上輕微錯誤，升為嚴重錯誤',
      en: 'Three or more minor faults on one item: escalated to serious',
    },
    noFaultsInPart: { zhHK: '呢部分一個剔都冇，揸得好穩陣！', en: 'No faults recorded in this part.' },
    faultEventsTitle: { zhHK: '錯誤事件紀錄', en: 'Fault events' },
    closeBtn: { zhHK: '關閉', en: 'Close' },
    retryDrillBtn: { zhHK: '即時重練此項目', en: 'Retry this drill' },
    retakeExamBtn: { zhHK: '重新考試', en: 'Retake exam' },
    notEvaluated: { zhHK: '未評核', en: 'Not evaluated' },
    partPassRetainedNote: {
      zhHK: '部份及格成績已獲保留，下次只須重考不及格部份。',
      en: 'The result for the passed part is retained; only the failed part needs to be retaken.',
    },
    instructorTipBadge: { zhHK: '師傅貼士', en: 'Instructor Tip' },
    instructorSummaryTitle: { zhHK: '師傅重點提點', en: 'Key Instructor Tips' },
    nextStationPrefix: { zhHK: '下一項目', en: 'Next' },
    nextStationBtn: { zhHK: '下一項目 →', en: 'Next Station →' },
  },
  faultSections: {
    part_b_parking: { zhHK: '倒後及泊車控制操作', en: 'Reversing and Parking Manoeuvres' },
    part_b_turnabout: { zhHK: '窄路掉頭', en: 'Turnabout in a Narrow Road' },
    part_b_hill: { zhHK: '斜路起步及溜後', en: 'Hill Start and Rollback' },
    part_b_control: { zhHK: '停車常規及駕駛操作', en: 'Stopping Rule and Driving Manoeuvres' },
    part_c_observation: { zhHK: '望鏡及擰頭望盲點', en: 'Mirror and Blind-Spot Observation' },
    part_c_signals: { zhHK: '打燈信號', en: 'Signalling' },
    part_c_positioning: {
      zhHK: '行車線、位置及安全距離',
      en: 'Traffic Lanes, Positioning and Safe Distance',
    },
    part_c_speed_control: {
      zhHK: '駕駛操作及車速控制',
      en: 'Driving Manoeuvres and Control of Speed',
    },
    part_c_traffic_controls: {
      zhHK: '交通標誌／交通燈號／交通控制人員的指示',
      en: 'Traffic Signs / Traffic Lights / Directions of Authorized Traffic Controllers',
    },
    part_c_hazards: { zhHK: '對危險之警覺及讓路', en: 'Hazard Recognition and Giving Way' },
    part_c_examiner_action: {
      zhHK: '危險駕駛／控制力不足',
      en: 'Dangerous Driving / Inadequate Control',
    },
  } as const satisfies TextRecord<FaultSectionId>,
  examResults: {
    COMBINED_PASS: {
      badge: { zhHK: '合併試及格', en: 'Combined Test: PASS' },
      summary: {
        zhHK: '乙部同丙部都及格，今次過咗合併試啦！',
        en: 'Both parts passed. You have passed the combined test!',
      },
    },
    PART_B_PASS_PART_C_FAIL: {
      badge: { zhHK: '乙部試及格，丙部試不及格', en: 'Part B passed, Part C failed' },
      summary: {
        zhHK: '乙部過咗關，成績會保留住；丙部唔及格，下次淨係重考丙部就得。',
        en: 'You passed Part B, and that result is kept. You only need to retake Part C.',
      },
    },
    PART_B_FAIL_PART_C_PASS: {
      badge: { zhHK: '乙部試不及格，丙部試及格', en: 'Part B failed, Part C passed' },
      summary: {
        zhHK: '丙部過咗關，成績會保留住；乙部唔及格，下次淨係重考乙部就得，睇吓黃紙剔咗邊啲項目，再練嗰幾樣。',
        en: 'You passed Part C, and that result is kept. You only need to retake Part B. Check which items were marked on the yellow sheet before you practise again.',
      },
    },
    COMBINED_FAIL: {
      badge: { zhHK: '合併試不及格', en: 'Combined Test: FAIL' },
      summary: {
        zhHK: '乙部同丙部都未過，唔使灰心，睇清楚黃紙上邊啲項目剔得多，慢慢練啦！',
        en: 'Neither part passed this time. Do not be discouraged: review the items with the most faults on the yellow sheet and keep practising.',
      },
    },
    PART_B_PASS: {
      badge: { zhHK: '乙部試及格', en: 'Part B: PASS' },
      summary: {
        zhHK: '乙部過咗啦！而家可以去考丙部喇。',
        en: 'Part B passed! You can now move on to Part C.',
      },
    },
    PART_B_FAIL: {
      badge: { zhHK: '乙部試不及格', en: 'Part B: FAIL' },
      summary: {
        zhHK: '乙部今次唔過，睇下黃紙邊個項目剔得最多，返去多練幾次就得。',
        en: 'You did not pass Part B this time. Check which item had the most faults on the yellow sheet and practise it again.',
      },
    },
    PART_C_PASS: {
      badge: { zhHK: '丙部試及格', en: 'Part C: PASS' },
      summary: {
        zhHK: '丙部路試過咗關啦，揸得幾穩陣喎！',
        en: 'You passed Part C. Well done for driving steadily!',
      },
    },
    PART_C_FAIL: {
      badge: { zhHK: '丙部試不及格', en: 'Part C: FAIL' },
      summary: {
        zhHK: '丙部今次唔過，唔使驚，睇吓黃紙剔咗邊啲項目，再嚟過啦！',
        en: 'You did not pass Part C this time. Do not panic: check which items were marked on the yellow sheet and try again.',
      },
    },
  } as const satisfies Readonly<Record<ExamResultState, ExamResultCopy>>,
  microDrill: {
    panelTitle: { zhHK: '特訓練習紀錄', en: 'Micro-Drill Log' },
    retryBtn: { zhHK: '即時重試', en: 'Retry now' },
    streakLabel: { zhHK: '連續及格次數', en: 'Pass streak' },
    bestStreakLabel: { zhHK: '最高連續及格次數', en: 'Best streak' },
    passRateLabel: { zhHK: '及格率', en: 'Pass rate' },
    attemptsLabel: { zhHK: '練習次數', en: 'Attempts' },
    retryLatencyLabel: { zhHK: '重試時間', en: 'Retry latency' },
    passToast: {
      zhHK: '今次過咗！穩陣喇，再嚟過一次啦！',
      en: 'Passed! Nice and steady. Go again!',
    },
    failToast: {
      zhHK: '唔過呀！睇清楚個提示，即刻再嚟過！',
      en: 'Not this time. Check the hint and go again right away!',
    },
    readyToast: { zhHK: '準備好喇，撳一下就即刻重練！', en: 'Ready. Tap once to retry instantly.' },
    noAttemptsYet: { zhHK: '尚未有練習紀錄', en: 'No attempts recorded yet' },
  },
} as const;
