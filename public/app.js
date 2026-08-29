const STATE_STORAGE_KEY = "focus-space.state.v1";
const CHAT_STORAGE_KEY = "focus-space.chat.v1";

const MODE_DEFINITIONS = Object.freeze({
  focus: {
    label: "专注时间",
    actionLabel: "开始专注",
    durations: [15, 25, 45, 60],
    defaultMinutes: 25,
  },
  "short-break": {
    label: "短休息",
    actionLabel: "开始休息",
    durations: [3, 5, 10, 15],
    defaultMinutes: 5,
  },
  "long-break": {
    label: "长休息",
    actionLabel: "开始休息",
    durations: [10, 15, 20, 30],
    defaultMinutes: 15,
  },
});

const INITIAL_COACH_MESSAGE = Object.freeze({
  role: "assistant",
  content: "你好，我是你的专注教练。选好当前任务后就开始吧；如果觉得任务太大，告诉我你要做什么，我会陪你拆出一个容易开始的小步骤。",
});

const elements = {
  todayLabel: document.querySelector("#todayLabel"),
  soundToggle: document.querySelector("#soundToggle"),
  sessionCount: document.querySelector("#sessionCount"),
  minuteCount: document.querySelector("#minuteCount"),
  modeTabs: document.querySelector("#modeTabs"),
  timerDial: document.querySelector("#timerDial"),
  timerMode: document.querySelector("#timerMode"),
  timerText: document.querySelector("#timerText"),
  timerRound: document.querySelector("#timerRound"),
  timerContextLabel: document.querySelector(".timer-context span"),
  activeTaskLabel: document.querySelector("#activeTaskLabel"),
  startButton: document.querySelector("#startButton"),
  startButtonLabel: document.querySelector("#startButtonLabel"),
  resetButton: document.querySelector("#resetButton"),
  skipButton: document.querySelector("#skipButton"),
  durationOptions: document.querySelector("#durationOptions"),
  taskForm: document.querySelector("#taskForm"),
  taskInput: document.querySelector("#taskInput"),
  taskList: document.querySelector("#taskList"),
  taskEmpty: document.querySelector("#taskEmpty"),
  completedTaskCount: document.querySelector("#completedTaskCount"),
  chatMessages: document.querySelector("#chatMessages"),
  chatForm: document.querySelector("#chatForm"),
  chatInput: document.querySelector("#chatInput"),
  sendButton: document.querySelector("#sendButton"),
  clearChat: document.querySelector("#clearChat"),
  quickPrompts: document.querySelector(".quick-prompts"),
  toast: document.querySelector("#toast"),
};

let state = loadState();
let chatMessages = loadChatMessages();
let chatBusy = false;
let chatError = "";
let audioContext = null;
let toastTimer = null;

rollDailyStats();
reconcileRunningTimer(false);
bindEvents();
renderAll();

setInterval(() => {
  rollDailyStats();
  reconcileRunningTimer(true);
}, 250);

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) reconcileRunningTimer(true);
});

function defaultState() {
  return {
    mode: "focus",
    durations: {
      focus: MODE_DEFINITIONS.focus.defaultMinutes,
      "short-break": MODE_DEFINITIONS["short-break"].defaultMinutes,
      "long-break": MODE_DEFINITIONS["long-break"].defaultMinutes,
    },
    remainingSeconds: MODE_DEFINITIONS.focus.defaultMinutes * 60,
    running: false,
    endAt: null,
    tasks: [],
    activeTaskId: null,
    soundEnabled: true,
    daily: {
      date: localDateKey(),
      completedSessions: 0,
      focusedMinutes: 0,
    },
  };
}

function loadState() {
  const fallback = defaultState();
  let raw;
  try {
    raw = JSON.parse(localStorage.getItem(STATE_STORAGE_KEY));
  } catch {
    return fallback;
  }
  if (!isPlainObject(raw)) return fallback;

  const mode = Object.hasOwn(MODE_DEFINITIONS, raw.mode) ? raw.mode : fallback.mode;
  const durations = { ...fallback.durations };
  for (const key of Object.keys(MODE_DEFINITIONS)) {
    const minutes = Number(raw.durations?.[key]);
    if (Number.isFinite(minutes) && minutes >= 1 && minutes <= 180) {
      durations[key] = Math.round(minutes);
    }
  }

  const maximumSeconds = durations[mode] * 60;
  const storedRemaining = Number(raw.remainingSeconds);
  const remainingSeconds = Number.isFinite(storedRemaining)
    ? Math.max(0, Math.min(maximumSeconds, Math.ceil(storedRemaining)))
    : maximumSeconds;
  const running = raw.running === true && Number.isFinite(raw.endAt);
  const tasks = Array.isArray(raw.tasks)
    ? raw.tasks
      .filter((task) => isPlainObject(task) && typeof task.text === "string")
      .map((task) => ({
        id: typeof task.id === "string" ? task.id : crypto.randomUUID(),
        text: task.text.trim().slice(0, 160),
        completed: task.completed === true,
        createdAt: typeof task.createdAt === "string"
          ? task.createdAt
          : new Date().toISOString(),
        completedAt: typeof task.completedAt === "string" ? task.completedAt : null,
      }))
      .filter((task) => task.text.length > 0)
    : [];
  const activeTaskId = tasks.some((task) =>
    task.id === raw.activeTaskId && !task.completed
  )
    ? raw.activeTaskId
    : null;

  return {
    mode,
    durations,
    remainingSeconds,
    running,
    endAt: running ? Number(raw.endAt) : null,
    tasks,
    activeTaskId,
    soundEnabled: raw.soundEnabled !== false,
    daily: {
      date: typeof raw.daily?.date === "string" ? raw.daily.date : localDateKey(),
      completedSessions: safeNonNegativeInteger(raw.daily?.completedSessions),
      focusedMinutes: safeNonNegativeInteger(raw.daily?.focusedMinutes),
    },
  };
}

function loadChatMessages() {
  let value;
  try {
    value = JSON.parse(localStorage.getItem(CHAT_STORAGE_KEY));
  } catch {
    return [{ ...INITIAL_COACH_MESSAGE }];
  }
  if (!Array.isArray(value)) return [{ ...INITIAL_COACH_MESSAGE }];
  const messages = value.filter((message) =>
    isPlainObject(message) &&
    ["user", "assistant"].includes(message.role) &&
    typeof message.content === "string" &&
    message.content.trim().length > 0
  ).map((message) => ({
    role: message.role,
    content: message.content,
  }));
  return messages.length > 0 ? messages : [{ ...INITIAL_COACH_MESSAGE }];
}

function bindEvents() {
  elements.modeTabs.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-mode]");
    if (button === null) return;
    setMode(button.dataset.mode);
  });

  elements.durationOptions.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-minutes]");
    if (button === null) return;
    setDuration(Number(button.dataset.minutes));
  });

  elements.startButton.addEventListener("click", toggleTimer);
  elements.resetButton.addEventListener("click", resetTimer);
  elements.skipButton.addEventListener("click", skipTimer);
  elements.soundToggle.addEventListener("click", () => {
    state.soundEnabled = !state.soundEnabled;
    saveState();
    renderSoundToggle();
    if (state.soundEnabled) {
      primeAudio();
      playChime(0.04);
    }
  });

  elements.taskForm.addEventListener("submit", (event) => {
    event.preventDefault();
    addTask(elements.taskInput.value);
  });

  elements.taskList.addEventListener("click", (event) => {
    const control = event.target.closest("button[data-action]");
    if (control === null) return;
    const item = control.closest("[data-task-id]");
    if (item === null) return;
    const { taskId } = item.dataset;
    if (control.dataset.action === "toggle") toggleTask(taskId);
    if (control.dataset.action === "activate") activateTask(taskId);
    if (control.dataset.action === "delete") deleteTask(taskId);
  });

  elements.chatForm.addEventListener("submit", (event) => {
    event.preventDefault();
    sendChatMessage();
  });
  elements.chatInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      elements.chatForm.requestSubmit();
    }
  });
  elements.chatInput.addEventListener("input", resizeChatInput);

  elements.quickPrompts.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-prompt]");
    if (button === null) return;
    elements.chatInput.value = button.dataset.prompt;
    resizeChatInput();
    elements.chatInput.focus();
  });

  elements.clearChat.addEventListener("click", () => {
    if (chatBusy) return;
    chatMessages = [{ ...INITIAL_COACH_MESSAGE }];
    chatError = "";
    saveChatMessages();
    renderChat(true);
    showToast("已经开始一段新对话");
  });
}

function renderAll() {
  renderDate();
  renderStats();
  renderModes();
  renderDurationOptions();
  renderTimer();
  renderTasks();
  renderSoundToggle();
  renderChat(true);
}

function renderDate() {
  elements.todayLabel.textContent = new Intl.DateTimeFormat("zh-CN", {
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(new Date());
}

function renderStats() {
  elements.sessionCount.textContent = String(state.daily.completedSessions);
  elements.minuteCount.textContent = String(state.daily.focusedMinutes);
  const completedToday = state.tasks.filter((task) =>
    task.completedAt !== null && localDateKey(new Date(task.completedAt)) === localDateKey()
  ).length;
  elements.completedTaskCount.textContent = String(completedToday);
}

function renderModes() {
  for (const button of elements.modeTabs.querySelectorAll("button[data-mode]")) {
    const active = button.dataset.mode === state.mode;
    button.setAttribute("aria-pressed", String(active));
  }
  document.body.dataset.mode = state.mode;
}

function renderDurationOptions() {
  elements.durationOptions.replaceChildren();
  const definition = MODE_DEFINITIONS[state.mode];
  for (const minutes of definition.durations) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.minutes = String(minutes);
    button.setAttribute("aria-pressed", String(state.durations[state.mode] === minutes));
    button.textContent = `${minutes} 分`;
    elements.durationOptions.append(button);
  }
}

function renderTimer() {
  const definition = MODE_DEFINITIONS[state.mode];
  const totalSeconds = state.durations[state.mode] * 60;
  const remaining = Math.max(0, Math.min(totalSeconds, state.remainingSeconds));
  const elapsedRatio = totalSeconds === 0 ? 0 : 1 - remaining / totalSeconds;
  elements.timerDial.style.setProperty("--progress", `${elapsedRatio * 360}deg`);
  elements.timerText.textContent = formatDuration(remaining);
  elements.timerMode.textContent = definition.label;
  elements.startButton.classList.toggle("is-running", state.running);
  elements.startButtonLabel.textContent = state.running ? "暂停计时" : definition.actionLabel;
  elements.startButton.setAttribute("aria-label", state.running ? "暂停计时" : definition.actionLabel);

  const round = state.daily.completedSessions % 4 + 1;
  elements.timerRound.textContent = state.mode === "focus"
    ? `第 ${round} / 4 轮`
    : state.mode === "short-break"
    ? "短暂离开屏幕"
    : "给自己一段完整休息";

  const activeTask = state.tasks.find((task) =>
    task.id === state.activeTaskId && !task.completed
  );
  if (state.mode === "focus") {
    elements.timerContextLabel.textContent = activeTask ? "本轮任务" : "正在专注";
    elements.activeTaskLabel.textContent = activeTask?.text ?? "先选择一件最重要的小事";
  } else {
    elements.timerContextLabel.textContent = "正在休息";
    elements.activeTaskLabel.textContent = state.mode === "short-break"
      ? "起身、喝水，把视线移开屏幕"
      : "真正停下来，让注意力恢复";
  }

  document.title = state.running
    ? `${formatDuration(remaining)} · ${definition.label}`
    : "专注间 · 把注意力留给此刻";
}

function renderTasks() {
  elements.taskList.replaceChildren();
  const ordered = [...state.tasks].sort((left, right) => {
    if (left.completed !== right.completed) return Number(left.completed) - Number(right.completed);
    return left.createdAt.localeCompare(right.createdAt);
  });

  for (const task of ordered) {
    const item = document.createElement("li");
    item.className = "task-item";
    item.classList.toggle("is-completed", task.completed);
    item.classList.toggle("is-active", task.id === state.activeTaskId);
    item.dataset.taskId = task.id;

    const check = document.createElement("button");
    check.type = "button";
    check.className = "task-check";
    check.dataset.action = "toggle";
    check.setAttribute("aria-label", task.completed ? `恢复任务：${task.text}` : `完成任务：${task.text}`);
    check.setAttribute("aria-pressed", String(task.completed));
    check.append(svgIcon("M4 8.5 7.1 12 14 4.5"));

    const main = document.createElement("button");
    main.type = "button";
    main.className = "task-main";
    main.dataset.action = "activate";
    main.disabled = task.completed;
    const text = document.createElement("strong");
    text.textContent = task.text;
    main.append(text);
    if (task.id === state.activeTaskId && !task.completed) {
      const status = document.createElement("span");
      status.textContent = "本轮任务";
      main.append(status);
    }

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "task-delete";
    remove.dataset.action = "delete";
    remove.setAttribute("aria-label", `删除任务：${task.text}`);
    remove.append(svgIcon("M5 7h14M9 7V4h6v3m2 0-.7 13H7.7L7 7m3 4v5m4-5v5"));

    item.append(check, main, remove);
    elements.taskList.append(item);
  }

  elements.taskEmpty.hidden = state.tasks.length > 0;
  renderStats();
  renderTimer();
}

function renderSoundToggle() {
  elements.soundToggle.setAttribute("aria-pressed", String(state.soundEnabled));
  elements.soundToggle.title = state.soundEnabled ? "关闭完成提示音" : "开启完成提示音";
}

function renderChat(scrollToEnd = false) {
  elements.chatMessages.replaceChildren();
  for (const message of chatMessages) {
    elements.chatMessages.append(chatMessageElement(message));
  }
  if (chatBusy) elements.chatMessages.append(loadingMessageElement());
  if (chatError.length > 0) {
    const error = document.createElement("div");
    error.className = "chat-error";
    error.textContent = chatError;
    elements.chatMessages.append(error);
  }
  elements.sendButton.disabled = chatBusy;
  elements.chatInput.disabled = chatBusy;
  elements.clearChat.disabled = chatBusy;
  if (scrollToEnd) {
    requestAnimationFrame(() => {
      elements.chatMessages.scrollTop = elements.chatMessages.scrollHeight;
    });
  }
}

function chatMessageElement(message) {
  const wrapper = document.createElement("article");
  wrapper.className = `chat-message ${message.role}`;
  const label = document.createElement("p");
  label.className = "chat-message-label";
  label.textContent = message.role === "assistant" ? "专注教练" : "你";
  const bubble = document.createElement("div");
  bubble.className = "chat-bubble";
  bubble.textContent = message.content;
  wrapper.append(label, bubble);
  return wrapper;
}

function loadingMessageElement() {
  const wrapper = document.createElement("article");
  wrapper.className = "chat-message assistant is-loading";
  const label = document.createElement("p");
  label.className = "chat-message-label";
  label.textContent = "专注教练";
  const bubble = document.createElement("div");
  bubble.className = "chat-bubble";
  for (let index = 0; index < 3; index += 1) {
    const dot = document.createElement("span");
    dot.className = "typing-dot";
    bubble.append(dot);
  }
  wrapper.append(label, bubble);
  return wrapper;
}

function setMode(mode) {
  if (!Object.hasOwn(MODE_DEFINITIONS, mode) || mode === state.mode) return;
  state.mode = mode;
  state.running = false;
  state.endAt = null;
  state.remainingSeconds = state.durations[mode] * 60;
  saveState();
  renderModes();
  renderDurationOptions();
  renderTimer();
}

function setDuration(minutes) {
  if (!MODE_DEFINITIONS[state.mode].durations.includes(minutes)) return;
  state.durations[state.mode] = minutes;
  state.running = false;
  state.endAt = null;
  state.remainingSeconds = minutes * 60;
  saveState();
  renderDurationOptions();
  renderTimer();
}

function toggleTimer() {
  if (state.running) {
    updateRemainingFromClock();
    state.running = false;
    state.endAt = null;
    showToast("计时已暂停");
  } else {
    if (state.remainingSeconds <= 0) {
      state.remainingSeconds = state.durations[state.mode] * 60;
    }
    state.running = true;
    state.endAt = Date.now() + state.remainingSeconds * 1000;
    primeAudio();
  }
  saveState();
  renderTimer();
}

function resetTimer() {
  state.running = false;
  state.endAt = null;
  state.remainingSeconds = state.durations[state.mode] * 60;
  saveState();
  renderTimer();
  showToast("本轮计时已重置");
}

function skipTimer() {
  const previousMode = state.mode;
  state.mode = nextMode(previousMode);
  state.running = false;
  state.endAt = null;
  state.remainingSeconds = state.durations[state.mode] * 60;
  saveState();
  renderModes();
  renderDurationOptions();
  renderTimer();
  showToast(previousMode === "focus" ? "已跳到休息" : "休息结束，准备回来专注");
}

function reconcileRunningTimer(render) {
  if (!state.running || !Number.isFinite(state.endAt)) return;
  const previous = state.remainingSeconds;
  updateRemainingFromClock();
  if (state.remainingSeconds <= 0) {
    finishTimer();
    return;
  }
  if (render && previous !== state.remainingSeconds) renderTimer();
}

function updateRemainingFromClock() {
  if (!state.running || !Number.isFinite(state.endAt)) return;
  state.remainingSeconds = Math.max(0, Math.ceil((state.endAt - Date.now()) / 1000));
}

function finishTimer() {
  const finishedMode = state.mode;
  state.running = false;
  state.endAt = null;
  state.remainingSeconds = 0;
  if (finishedMode === "focus") {
    state.daily.completedSessions += 1;
    state.daily.focusedMinutes += state.durations.focus;
  }
  const next = nextMode(finishedMode);
  state.mode = next;
  state.remainingSeconds = state.durations[next] * 60;
  saveState();
  playChime(0.11);
  renderStats();
  renderModes();
  renderDurationOptions();
  renderTimer();
  showToast(finishedMode === "focus" ? "这一轮完成了，去休息一下吧" : "休息结束，准备开始下一轮");
}

function nextMode(currentMode) {
  if (currentMode !== "focus") return "focus";
  return state.daily.completedSessions > 0 && state.daily.completedSessions % 4 === 0
    ? "long-break"
    : "short-break";
}

function addTask(rawText) {
  const text = rawText.trim().slice(0, 160);
  if (text.length === 0) return;
  const task = {
    id: crypto.randomUUID(),
    text,
    completed: false,
    createdAt: new Date().toISOString(),
    completedAt: null,
  };
  state.tasks.push(task);
  if (state.activeTaskId === null) state.activeTaskId = task.id;
  elements.taskInput.value = "";
  saveState();
  renderTasks();
  showToast("任务已加入今天的列表");
}

function toggleTask(taskId) {
  const task = state.tasks.find((candidate) => candidate.id === taskId);
  if (task === undefined) return;
  task.completed = !task.completed;
  task.completedAt = task.completed ? new Date().toISOString() : null;
  if (task.completed && state.activeTaskId === task.id) state.activeTaskId = null;
  saveState();
  renderTasks();
  if (task.completed) showToast("做得好，任务已完成");
}

function activateTask(taskId) {
  const task = state.tasks.find((candidate) => candidate.id === taskId && !candidate.completed);
  if (task === undefined) return;
  state.activeTaskId = task.id;
  saveState();
  renderTasks();
  showToast("已设为本轮任务");
}

function deleteTask(taskId) {
  const index = state.tasks.findIndex((task) => task.id === taskId);
  if (index === -1) return;
  state.tasks.splice(index, 1);
  if (state.activeTaskId === taskId) state.activeTaskId = null;
  saveState();
  renderTasks();
}

async function sendChatMessage() {
  if (chatBusy) return;
  const content = elements.chatInput.value.trim();
  if (content.length === 0) return;

  chatMessages.push({ role: "user", content });
  saveChatMessages();
  elements.chatInput.value = "";
  resizeChatInput();
  chatBusy = true;
  chatError = "";
  renderChat(true);

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: chatMessages,
        context: currentFocusContext(),
      }),
    });
    const raw = await response.text();
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      throw new Error("服务返回了无法读取的响应");
    }
    if (!response.ok) {
      throw new Error(payload?.error?.message || "专注教练暂时无法回复");
    }
    const assistantContent = completionContent(payload);
    if (assistantContent === null) {
      throw new Error("专注教练没有返回可显示的内容");
    }
    chatMessages.push({ role: "assistant", content: assistantContent });
    saveChatMessages();
  } catch (error) {
    chatError = error instanceof Error
      ? `${error.message}。你的消息已经保留，可以稍后再试。`
      : "专注教练暂时无法回复。你的消息已经保留，可以稍后再试。";
  } finally {
    chatBusy = false;
    renderChat(true);
    elements.chatInput.focus();
  }
}

function currentFocusContext() {
  if (state.running) updateRemainingFromClock();
  const activeTask = state.tasks.find((task) =>
    task.id === state.activeTaskId && !task.completed
  );
  return {
    mode: state.mode,
    currentTask: activeTask?.text ?? null,
    remainingSeconds: state.remainingSeconds,
    completedSessions: state.daily.completedSessions,
    focusedMinutes: state.daily.focusedMinutes,
  };
}

function completionContent(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === "string" && content.trim().length > 0) {
    return content.trim();
  }
  if (Array.isArray(content)) {
    const text = content
      .filter((part) => part?.type === "text" && typeof part.text === "string")
      .map((part) => part.text)
      .join("")
      .trim();
    return text.length > 0 ? text : null;
  }
  return null;
}

function resizeChatInput() {
  elements.chatInput.style.height = "auto";
  elements.chatInput.style.height = `${Math.min(elements.chatInput.scrollHeight, 112)}px`;
}

function rollDailyStats() {
  const today = localDateKey();
  if (state.daily.date === today) return;
  state.daily = { date: today, completedSessions: 0, focusedMinutes: 0 };
  saveState();
  renderDate();
  renderStats();
}

function saveState() {
  try {
    localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // The app remains usable when browser storage is unavailable.
  }
}

function saveChatMessages() {
  try {
    localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(chatMessages));
  } catch {
    // The current in-memory conversation remains available for this tab.
  }
}

function primeAudio() {
  if (!state.soundEnabled) return;
  try {
    audioContext ??= new AudioContext();
    if (audioContext.state === "suspended") audioContext.resume();
  } catch {
    audioContext = null;
  }
}

function playChime(volume) {
  if (!state.soundEnabled) return;
  try {
    primeAudio();
    if (audioContext === null) return;
    const now = audioContext.currentTime;
    for (const [offset, frequency] of [[0, 523.25], [0.16, 659.25]]) {
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0, now + offset);
      gain.gain.linearRampToValueAtTime(volume, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.42);
      oscillator.connect(gain).connect(audioContext.destination);
      oscillator.start(now + offset);
      oscillator.stop(now + offset + 0.44);
    }
  } catch {
    // Audio feedback is optional.
  }
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    elements.toast.classList.remove("is-visible");
  }, 2600);
}

function svgIcon(pathData) {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  svg.setAttribute("viewBox", "0 0 18 18");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(namespace, "path");
  path.setAttribute("d", pathData);
  svg.append(path);
  return svg;
}

function formatDuration(seconds) {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

function localDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function safeNonNegativeInteger(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.round(number)) : 0;
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
