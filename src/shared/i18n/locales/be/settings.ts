export default {
  title: "Налады",
  sections: {
    hermesAgent: "Hermes Agent",
    appearance: "Выгляд",
    privacy: "Прыватнасць",
    credentialPool: "Пул уліковых даных",
  },
  nav: {
    groups: {
      general: "Агульныя",
      hermes: "Hermes One",
    },
    appearance: "Выгляд",
    language: "Мова",
    pets: "Гадаванцы",
    notifications: "Апавяшчэнні",
    privacy: "Прыватнасць",
    connection: "Падключэнне",
    network: "Сетка",
    data: "Даныя",
    about: "Пра праграму і абнаўленні",
    community: "Супольнасць",
    logs: "Журналы і дыягностыка",
  },
  agentSubtitle: "Лакальны рухавік AI",
  desktopTitle: "Hermes One Desktop",
  desktopSubtitle: "Гэтая настольная праграма",
  statusUpToDate: "Актуальна",
  statusUpdateAvailable: "Ёсць абнаўленне",
  statusUpdateReady: "Абнаўленне гатова",
  statusDesktopUpdateRequired: "Патрэбна абнавіць настольную праграму",
  agentNewerThanDesktop:
    "Гэты агент выкарыстоўвае навейшы інтэрфейс, чым падтрымлівае настольная праграма. Праверце абнаўленне ніжэй, каб аднавіць поўную сумяшчальнасць.",
  checkForUpdates: "Праверыць абнаўленні",
  checkingUpdates: "Праверка…",
  downloadUpdate: "Спампаваць абнаўленне",
  retry: "Паўтарыць",
  onLatestVersion: "У вас апошняя версія.",
  theme: {
    label: "Тэма",
    system: "Сістэмная",
    light: "Светлая",
    dark: "Цёмная",
    more: "яшчэ {{count}}…",
  },
  roundedCorners: {
    label: "Закругленыя куты",
    hint: "Выключыце, каб куты ва ўсёй праграме былі прамымі",
  },
  font: {
    label: "Шрыфт",
    manrope: "Manrope",
    gsans: "G Sans",
    hint: "Выберыце шрыфт інтэрфейсу",
  },
  pet: {
    label: "Гадаванцы",
    hint: "Агульныя з Hermes Agent і афіцыйнай настольнай праграмай для гэтага профілю.",
    loading: "Загрузка гадаванцаў…",
    enabled: "Паказваць гадаванца",
    scale: "Памер",
    search: "Пошук гадаванцаў",
    active: "Актыўны",
    installed: "Усталяваны",
    available: "Даступны",
    rename: "Перайменаваць",
    export: "Экспарт",
    remove: "Прыбраць",
    confirmRemove: "Прыбраць {{name}} з гэтага профілю?",
  },
  hardwareAcceleration: {
    label: "Апаратнае паскарэнне",
    auto: "Аўта",
    on: "Заўсёды ўкл.",
    off: "Заўсёды выкл.",
    hint: "Выкарыстоўваць GPU для рэндэрынгу, калі ён даступны.",
    envOverride:
      "Перакрываецца зменнай асяроддзя HERMES_DISABLE_GPU — гэта налада не дзейнічае, пакуль зменную не прыбраць.",
    restartToApply: "Пачне дзейнічаць пасля перазапуску.",
    restartNow: "Перазапусціць зараз",
    saveFailed: "Не ўдалося захаваць наладу.",
  },
  language: {
    label: "Мова",
    english: "English",
    indonesian: "Bahasa Indonesia",
    japanese: "日本語",
    spanish: "Español",
    chinese: "中文",
    portuguese: "Português",
    turkish: "Türkçe",
    hint: "Выберыце мову інтэрфейсу",
  },
  notifications: {
    completionSound: "Прайграваць гук пасля завяршэння адказу",
    completionSoundHint:
      "Дзейнічае для актыўных і фонавых размоў. Візуальныя індыкатары стану застаюцца ўключанымі.",
  },
  spellcheck: {
    enable: "Уключыць праверку арфаграфіі",
    enableHint: "Паказваць прапановы правапісу ў палях паведамленняў.",
    useSystem: "Выкарыстоўваць сістэмныя мовы",
    useSystemHint:
      "Выкарыстоўваць слоўнікі, якія Electron выбраў з моўных налад вашай аперацыйнай сістэмы.",
    chooseLanguages: "Выбраць мовы праверкі арфаграфіі",
    chooseLanguagesHint:
      "Выберыце адзін або некалькі ўсталяваных слоўнікаў. Выбар дзейнічае адразу.",
    unavailable: "У гэтай усталёўцы няма слоўнікаў для праверкі арфаграфіі.",
  },
  chatRouting: {
    providerUnavailable: "Выбар у воблаку недаступны. Чат працуе як звычайна.",
    restart: "Закрыйце і зноў адкрыйце Hermes One, каб загрузіць гэту наладу.",
    allowance:
      "Запыты ў воблака · Засталося {{remaining}} з {{limit}} · Абнаўленне а {{time}}",
    exhausted: "Дасягнуты дзённы ліміт. Чат працуе як звычайна.",
    zeroLimit: "Выбар у воблаку выключаны. Чат працуе як звычайна.",
    unavailable: "Дзённы ліміт недаступны.",
    label: "Hermes One Decision Model",
    hint: "Выбірае інструменты і навыкі лакальна. Можа адправіць у воблака да 512 сімвалаў.",
    detailsLabel: "Што адпраўляецца ў воблака?",
    details:
      "У некаторых лакальных чатах Hermes One адпраўляе пастаўшчыку воблачных паслуг да 10 назваў інструментаў і навыкаў і ўзор паведамлення. З доўгіх паведамленняў адпраўляюцца толькі першыя і апошнія 256 сімвалаў. Дзённы ліміт агульны для ўсіх прылад. Hermes Agent атрымлівае паведамленне цалкам, нават калі час чакання скончыўся.",
    signedOut:
      "Каб карыстацца гэтай функцыяй, увайдзіце ў Hermes One у раздзеле «{{providers}}».",
    readFailed: "Не ўдалося загрузіць наладу перадачы даных.",
    saveFailed: "Не ўдалося захаваць наладу перадачы даных. Паўтарыце спробу.",
  },
  analytics: {
    label: "Дасылаць ананімную статыстыку выкарыстання",
    hint: "Дапамагае паляпшаць Hermes One без перадачы чатаў і файлаў.",
  },
  notDetected: "Не выяўлена",
  updatedSuccessfully: "Паспяхова абноўлена!",
  updateSuccess: "Hermes паспяхова абноўлены.",
  updateFailed: "Не ўдалося абнавіць.",
  version: "v{{version}}",
  proxyPlaceholder: "напр. socks5://127.0.0.1:1080 або http://proxy:8080",
  modelNamePlaceholder: "напр. anthropic/claude-opus-4.6",
  modelBaseUrlPlaceholder: "http://localhost:1234/v1",
  networkSection: "Сетка",
  forceIpv4: "Прымусовы IPv4",
  forceIpv4Hint:
    "Выключыць IPv6, каб выправіць праблемы з тайм-аўтамі падключэння ў некаторых сетках",
  httpProxy: "HTTP-праксі",
  httpProxyHint:
    "SOCKS-праксі або HTTP-праксі для ўсіх зыходных падключэнняў (пакіньце пустым для аўтавызначэння)",
  saved: "Захавана",
  providerHint:
    "Выберыце правайдэра мадэляў або вызначце яго аўтаматычна па API-ключы",
  customProviderHint:
    "Можна выкарыстоўваць любы API, сумяшчальны з OpenAI (LM Studio, Ollama, vLLM і інш.)",
  modelHint:
    "Назва мадэлі па змаўчанні (пакіньце пустым, каб выкарыстоўваць мадэль па змаўчанні правайдэра)",
  refreshModels: "Абнавіць спіс мадэляў",
  discoveringModels: "Загрузка даступных мадэляў…",
  discoveredCount:
    "Даступна мадэляў: {{count}} — пачніце ўводзіць, каб адфільтраваць",
  discoveryNoKey:
    "Задайце API-ключ гэтага правайдэра ў .env, каб загрузіць спіс даступных мадэляў",
  discoveryError:
    "Не ўдалося атрымаць спіс мадэляў правайдэра — але назву мадэлі можна ўвесці ўручную",
  customBaseUrlHint: "Эндпойнт API, сумяшчальны з OpenAI",
  compatApiKeyHint:
    "Захоўваецца як {{envVar}} — абавязковы для знешніх эндпойнтаў, неабавязковы для localhost.",
  poolHint:
    "Дадайце некалькі API-ключоў аднаго правайдэра для аўтаматычнай ратацыі і размеркавання нагрузкі. Hermes будзе перабіраць іх па чарзе.",
  add: "Дадаць",
  remove: "Прыбраць",
  keyLabel: "Ключ",
  empty: "(пуста)",
  dataSection: "Даныя",
  dataHint:
    "Экспартуйце або імпартуйце канфігурацыю Hermes, сесіі, навыкі і памяць.",
  backingUp: "Стварэнне рэзервовай копіі…",
  exportBackup: "Экспарт рэзервовай копіі",
  importing: "Імпартаванне…",
  importBackup: "Імпарт рэзервовай копіі",
  logsSection: "Журналы",
  refresh: "Абнавіць",
  emptyLog: "(пуста)",
  updating: "Абнаўленне…",
  updateEngine: "Абнавіць рухавік",
  latestVersion: "Ужо актуальна",
  autoUpgradeDesktop: "Аўтаматычна абнаўляць настольную праграму",
  autoUpgradeDesktopHint:
    "Аўтаматычна спампоўваць новыя рэлізы Hermes One з GitHub пры запуску праграмы. Выключыце гэта, каб пры запуску паказвалася толькі кнопка абнаўлення, а спампоўка пачыналася пасля націску.",
  runningDiagnosis: "Выконваецца дыягностыка…",
  runDiagnosis: "Запусціць дыягностыку",
  running: "Выконваецца…",
  debugDump: "Адладачны дамп",
  migrationDetected: "Выяўлена ўсталяванне OpenClaw",
  migrationDesc:
    "OpenClaw знойдзены ў <code>{{path}}</code>. Вы можаце перанесці сваю канфігурацыю, API-ключы, сесіі і навыкі ў Hermes.",
  migrationDismiss: "Больш не паказваць",
  migrating: "Перанос…",
  migrateToHermes: "Перанесці ў Hermes",
  skip: "Прапусціць",
  appearanceHint: "Выберыце пажаданы выгляд інтэрфейсу",
  apiKeyPlaceholder: "API-ключ",
  labelPlaceholder: "Назва ({{optional}})",
  connectionSection: "Падключэнне",
  savedConnections: "Захаваныя падключэнні",
  savedConnectionsHint:
    "Выберыце, якое ўсталяванне Hermes выкарыстоўваюць новыя чаты і налады.",
  addConnection: "Дадаць падключэнне",
  connectionName: "Назва падключэння",
  renameConnection: "Перайменаваць",
  removeConnectionConfirm: "Прыбраць падключэнне «{{name}}»?",
  connectionCreated: "Падключэнне створана.",
  connectionRenamed: "Падключэнне перайменавана.",
  connectionSelected: "Падключэнне выбрана.",
  connectionRemoved: "Падключэнне прыбрана.",
  modeLocal: "Лакальна",
  modeRemote: "Аддалена",
  modeLocalHint: "Выкарыстоўваецца Hermes, усталяваны на гэтай прыладзе",
  modeRemoteHint: "Падключыцца да сервера API Hermes у вашай сетцы або воблаку",
  remoteUrl: "URL аддаленага сервера",
  remoteUrlHint:
    "URL сервера API Hermes (павінен прадастаўляць доступ да /health і /v1/chat/completions)",
  remoteApiKey: "API-ключ",
  remoteApiKeyHint:
    "Адпавядае API_SERVER_KEY на аддаленым хосце. Пакіньце пустым, калі сервер прымае запыты без аўтэнтыфікацыі.",
  remoteAuthDetecting:
    "Аўтэнтыфікацыя вызначаецца аўтаматычна. Уводзьце токен толькі для шлюзаў з аўтэнтыфікацыяй па токене.",
  remoteOAuthTitle: "Аўтэнтыфікацыя праз браўзер",
  remoteOAuthHint:
    "Гэты шлюз выкарыстоўвае OAuth. Увайдзіце праз бяспечнае акно браўзера, каб працягнуць.",
  remoteOAuthConnected: "Вы ўвайшлі ў аддалены шлюз.",
  remoteOAuthSignIn: "Увайсці праз браўзер",
  remoteOAuthSignOut: "Выйсці",
  remoteOAuthWorking: "Выконваецца…",
  remoteOAuthLoginSuccess: "Уваход у аддалены шлюз завершаны.",
  remoteOAuthLoginFailed: "Не ўдалося ўвайсці ў аддалены шлюз.",
  remoteOAuthCancelled: "Уваход у аддалены шлюз скасаваны.",
  remoteOAuthLogoutSuccess: "Вы выйшлі з аддаленага шлюза.",
  remoteChatTransportHint:
    "Аўтаматычна вызначае аўтэнтыфікацыю па токене або праз панэль OAuth. OAuth ніколі не пераходзіць на састарэлы аддалены API, калі ўваход адсутнічае або скончыўся.",
  testingConnection: "Праверка…",
  testConnection: "Праверыць падключэнне",
  save: "Захаваць",
  serverConfigTitle: "Канфігурацыя сервера",
  serverConfigHint:
    "Вы падключаны да аддаленага сервера Hermes. Выбар мадэлі, API-ключы правайдэраў і ўліковыя даныя наладжваюцца на серверы ў <code>~/.hermes/.env</code> і <code>config.yaml</code>. Змяніце іх на хосце (напр. <code>docker exec -it hermes vi /opt/data/.env</code>) і перазапусціце кантэйнер.",
  connectionMode: "Рэжым падключэння",
  switchedToLocal: "Пераключана на лакальны рэжым",

  // Community
  communityTitle: "Супольнасць",
  communityHint:
    "Далучайцеся да нашага канала Discord, каб задаваць пытанні, паведамляць пра праблемы і мець зносіны з іншымі карыстальнікамі Hermes.",
  joinDiscord: "Далучыцца да канала Discord",
  communityLinksHint:
    "Будзьце на сувязі з супольнасцю Hermes One, атрымлівайце дапамогу і будзьце ў курсе навін.",
  linkWebsite: "Сайт",
  linkDiscord: "Discord",
  linkX: "X",
  linkTelegram: "Telegram",
  supportTitle: "Падтрымаць распрацоўшчыка",
  supportHint:
    "Hermes One — бясплатная праграма з адкрытым зыходным кодам. Калі яна вам дапамагае, падтрымайце яе распрацоўку.",
  supportKofi: "Падтрымаць на Ko-fi",

  // SSH & Server Config
  modeSsh: "SSH-тунэль",
  modeSshHint:
    "Тунэль да аддаленага Hermes праз SSH — без адкрытых партоў і API-ключоў.",
  sessionDisabledTitle:
    "Гісторыя сесій выключана — API_SERVER_KEY не зададзены",
  sessionDisabledDesc:
    "Без ключа API-сервера шлюз не можа аўтэнтыфікаваць запыты на працяг сесіі. Паведамленні будуць дасылацца, але гісторыя размовы не захаваецца паміж перазапускамі.",
  generateKey: "Згенераваць і захаваць ключ",
  generating: "Генерацыя…",
  remoteEnvTitle: "Задайце API_SERVER_KEY на аддаленым серверы",
  remoteEnvSshDesc:
    "Рэжым SSH: дадайце API_SERVER_KEY=<your-key> у ~/.hermes/profiles/<profile>/.env на аддаленым хосце і перазапусціце там шлюз.",
  remoteEnvDesc:
    "Аддалены рэжым: дадайце API_SERVER_KEY=<your-key> у .env на вашым аддаленым серверы Hermes і перазапусціце шлюз.",
  sshHost: "Хост SSH",
  sshPort: "Порт SSH",
  sshUsername: "Імя карыстальніка",
  sshKeyPath: "Шлях да прыватнага ключа",
  sshKeyPathOptional: "(неабавязкова, па змаўчанні ~/.ssh/id_rsa)",
  sshRemotePort: "Порт аддаленага Hermes",
  sshRemotePortDefault: "(па змаўчанні 8642)",
  sshHint:
    "Пераканайцеся, што каманда ssh {{cmd}} выконваецца без запыту пароля. Першае падключэнне давярае ключу хоста і захоўвае яго ў ~/.ssh/known_hosts; калі пазней гэты ключ зменіцца, SSH адмовіць у падключэнні.",
  sshHintWelcome:
    "Выкарыстоўвае сістэмны SSH. Пераканайцеся, што каманда ssh {{cmd}} ужо выконваецца без запыту пароля.",
  testingSsh: "Праверка SSH…",
  testSsh: "Праверыць SSH-падключэнне",
  connectSsh: "Падключыцца праз SSH",
  sshTitle: "Падключэнне праз SSH",
  sshSubtitle:
    "Тунэль да аддаленага Hermes праз SSH — без адкрытых партоў і API-ключоў.",
  sshHostPlaceholder: "192.168.1.100 або myserver.local",
  sshUsernamePlaceholder: "hermes",
  sshErrorRequired: "Патрабуюцца хост і імя карыстальніка.",
  sshErrorConnection:
    "Не ўдалося падключыцца праз SSH або дасягнуць Hermes на аддаленым хосце. Праверце:\n• ключ SSH слушны (або працуе прадвызначаны ~/.ssh/id_rsa)\n• шлюз Hermes запушчаны на аддаленым хосце\n• порт аддаленага Hermes слушны (па змаўчанні 8642)",
  sshErrorFailed: "Праверка SSH-падключэння не ўдалася: {{msg}}",
  sshErrorFailedSimple: "Праверка SSH-падключэння не ўдалася.",
  remoteErrorUrl: "Калі ласка, увядзіце URL.",
  remoteErrorConnection:
    "Не ўдалося дасягнуць Hermes па гэтым URL. Праверце URL і API-ключ.\n\nПакіньце ключ пустым, калі сервер прымае запыты без аўтэнтыфікацыі (напр. праз SSH-тунэль да localhost).",
  remoteErrorFailed: "Праверка падключэння не ўдалася.",
  sshSuccess: "SSH-тунэль падключаны!",
  sshErrorRequiredSimple: "Патрабуюцца хост і імя карыстальніка",
  sshDockerTitle: "Аддаленае ўсталяванне Hermes",
  sshDockerDetect: "Выявіць аддаленае ўсталяванне",
  sshDockerDetecting: "Выяўленне…",
  sshDockerDetectHint:
    "Правярае хост SSH на наяўнасць усталёўкі Hermes — у тым ліку Hermes у кантэйнеры Docker (Coolify, Compose, NAS).",
  sshDockerHostInstall:
    "Hermes CLI знойдзены на хосце — дадатковая наладка не патрэбна.",
  sshDockerNoDocker:
    "Усталёўка Hermes на хосце не знойдзена, і Docker недаступны для гэтага карыстальніка SSH.",
  sshDockerNoContainers:
    "Усталёўка Hermes на хосце не знойдзена, і запушчаныя кантэйнеры Hermes у Docker не выяўлены.",
  sshDockerContainersFound: "Кантэйнеры Hermes у Docker на гэтым хосце:",
  sshDockerSelectPrompt:
    "Запушчана некалькі кантэйнераў Hermes — выберыце той, які павінна выкарыстоўваць гэта падключэнне.",
  sshDockerNoDataMount: "том даных не прымацаваны да /opt/data",
  sshDockerPortMatch: "публікуе порт {{port}}",
  sshDockerConfigured:
    "Доступ да Docker наладжаны для кантэйнера «{{name}}» — Hermes CLI і даныя даступныя праз SSH.",
  sshDockerConfiguredOther:
    "Аддаленая праграма запуску зараз накіроўвае на кантэйнер «{{name}}». Запусціце наладку зноў, каб пераключыць яе.",
  sshDockerCustomLauncher:
    "На гэтым хосце ёсць уласная аддаленая праграма запуску (~/.config/hermes-desktop/remote-hermes). Hermes Desktop выкарыстае яе без змен і не перазапіша.",
  sshDockerHomeDirConflict:
    "На хосце ~/.hermes існуе як рэальны каталог, таму яго нельга звязаць з томам даных кантэйнера. Перанясіце яго ў іншае месца (напр. mv ~/.hermes ~/.hermes.host-backup) і паўтарыце выяўленне.",
  sshDockerSetup: "Наладзіць доступ да Docker",
  sshDockerSettingUp: "Наладка…",
  sshDockerSetupHint:
    "Стварае на хосце SSH ад імя {{user}} два файлы: праграму запуску ~/.config/hermes-desktop/remote-hermes, якая выконвае Hermes CLI у выбраным кантэйнеры, і сімвалічную спасылку ~/.hermes на том даных кантэйнера. Унутры кантэйнера нічога не змяняецца.",
  sshDockerSetupDone: "Доступ да Docker гатовы — {{version}}",
  sshDockerSetupFailed: "Наладка не ўдалася: {{msg}}",
  sshDockerInspectFailed: "Не ўдалося даследаваць аддалены хост: {{msg}}",
  remoteSuccess: "Паспяхова падключана!",
  remoteErrorRequiredSimple: "Калі ласка, увядзіце URL",
  remoteErrorFailedSimple: "Не ўдалося дасягнуць сервера",
  apiGenerated: "API-ключ згенераваны — шлюз перазапускаецца…",
} as const;
