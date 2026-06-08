const studentRguIdInput = document.getElementById("studentRguId");
const studentUserIdInput = document.getElementById("studentUserId");
const gradeInput = document.getElementById("grade");
const feedbackInput = document.getElementById("feedback");
const autoSubmitInput = document.getElementById("autoSubmit");
const toggleMicBtn = document.getElementById("toggleMic");
const micStatus = document.getElementById("micStatus");
const runBtn = document.getElementById("run");
const messageEl = document.getElementById("message");
const sheetWebhookUrlInput = document.getElementById("sheetWebhookUrl");
const rubricInputs = [
  { el: document.getElementById("rubric1"), weight: 3 },
  { el: document.getElementById("rubric2"), weight: 1 },
  { el: document.getElementById("rubric3"), weight: 1 },
  { el: document.getElementById("rubric4"), weight: 3 },
  { el: document.getElementById("rubric5"), weight: 1 },
  { el: document.getElementById("rubric6"), weight: 2 },
  { el: document.getElementById("rubric7"), weight: 2 }
];

let listening = false;
let recognition = null;
let finalTranscript = "";
let speechMode = "popup";
let lastContextStudentUserId = "";
let shouldKeepListening = false;
let restartTimer = null;

const GRADE_ORDER = {
  A: 0,
  B: 1,
  C: 2,
  D: 3,
  E: 4,
  F: 5,
  "N/S": 6
};

function setMessage(text, isError = false) {
  messageEl.textContent = text;
  messageEl.classList.toggle("error", isError);
}

function applySpeechUiState(isListening) {
  listening = isListening;
  const modeLabel = speechMode === "tab" ? " (Moodle tab)" : "";
  micStatus.textContent = isListening ? `Listening${modeLabel}...` : "Idle";
  toggleMicBtn.textContent = isListening ? "Stop voice" : "Start voice";
}

function clearRestartTimer() {
  if (restartTimer) {
    window.clearTimeout(restartTimer);
    restartTimer = null;
  }
}

function normalizeTranscript(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function appendFeedbackText(text) {
  const chunk = normalizeTranscript(text);
  if (!chunk) {
    return;
  }

  const current = normalizeTranscript(feedbackInput.value);
  if (!current) {
    feedbackInput.value = chunk;
    return;
  }

  if (current.endsWith(chunk)) {
    return;
  }

  feedbackInput.value = `${current} ${chunk}`;
}

function isAtOrBetter(actual, threshold) {
  if (!(actual in GRADE_ORDER) || !(threshold in GRADE_ORDER)) {
    return false;
  }
  return GRADE_ORDER[actual] <= GRADE_ORDER[threshold];
}

function calculateFinalGradeFromRubric() {
  const values = rubricInputs.map(({ el, weight }) => ({
    grade: el?.value || "",
    weight
  }));

  if (values.some((item) => !item.grade)) {
    return "";
  }

  const totalWeight = values.reduce((sum, item) => sum + item.weight, 0);
  if (!totalWeight) {
    return "";
  }

  const weightedPctAtOrBetter = (threshold) => {
    const weight = values.reduce((sum, item) => {
      return sum + (isAtOrBetter(item.grade, threshold) ? item.weight : 0);
    }, 0);
    return (weight / totalWeight) * 100;
  };

  const pA = weightedPctAtOrBetter("A");
  const pB = weightedPctAtOrBetter("B");
  const pC = weightedPctAtOrBetter("C");
  const pD = weightedPctAtOrBetter("D");
  const pE = weightedPctAtOrBetter("E");

  if (pA >= 50 && pB >= 75) {
    return "A";
  }
  if (pB >= 50 && pC >= 75) {
    return "B";
  }
  if (pC >= 50 && pD >= 75) {
    return "C";
  }
  if (pD >= 50 && pE >= 75) {
    return "D";
  }
  if (pE >= 50) {
    return "E";
  }
  return "F";
}

function refreshCalculatedGrade() {
  gradeInput.value = calculateFinalGradeFromRubric();
}

function getRubricGradeValues() {
  return rubricInputs.map(({ el }) => el?.value || "");
}

async function loadSheetWebhookUrl() {
  const data = await chrome.storage.local.get("sheetWebhookUrl");
  sheetWebhookUrlInput.value = data?.sheetWebhookUrl || "";
}

async function saveSheetWebhookUrl() {
  const url = sheetWebhookUrlInput.value.trim();
  await chrome.storage.local.set({ sheetWebhookUrl: url });
}

async function appendRowToGoogleSheet(payload) {
  const webhookUrl = sheetWebhookUrlInput.value.trim();
  if (!webhookUrl) {
    return { ok: true, skipped: true };
  }

  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    throw new Error(`Sheet logging failed (${res.status}).`);
  }

  let responseText = "";
  try {
    responseText = await res.text();
  } catch (_) {
    return { ok: true, skipped: false };
  }

  if (!responseText) {
    return { ok: true, skipped: false };
  }

  try {
    const json = JSON.parse(responseText);
    if (json && json.ok === false) {
      throw new Error(json.error || "Apps Script returned ok:false.");
    }
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { ok: true, skipped: false };
    }
    throw error;
  }

  return { ok: true, skipped: false };
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0];
}

function isMoodleGraderUrl(url) {
  if (!url) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return (
      parsed.origin === "https://campusmoodle.rgu.ac.uk" &&
      parsed.pathname === "/mod/assign/view.php" &&
      parsed.searchParams.get("action") === "grader"
    );
  } catch (_) {
    return false;
  }
}

async function tryStartTabSpeech() {
  const tab = await getActiveTab();
  if (!tab?.id || !isMoodleGraderUrl(tab.url)) {
    setMessage("Popup mic blocked. Open Moodle grader tab and retry Start voice.", true);
    return false;
  }

  try {
    await ensureTabSpeechBridge(tab.id);
    const response = await chrome.tabs.sendMessage(tab.id, {
      type: "MQG_TOGGLE_TAB_SPEECH",
      resetTranscript: !listening
    });
    if (!response?.ok) {
      setMessage(response?.error || "Could not start tab dictation.", true);
      return false;
    }

    speechMode = "tab";
    applySpeechUiState(Boolean(response.listening));
    if (response.listening) {
      setMessage("Using Moodle tab mic mode.");
    }
    return true;
  } catch (error) {
    setMessage(error?.message || "Could not connect to Moodle grader tab.", true);
    return false;
  }
}

async function pingTabListener(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: "MQG_PING" });
    return Boolean(response?.ok);
  } catch (_) {
    return false;
  }
}

async function ensureTabSpeechBridge(tabId) {
  const hasListener = await pingTabListener(tabId);
  if (hasListener) {
    return;
  }

  if (!chrome.scripting?.executeScript) {
    throw new Error("Extension permissions changed. Reload extension in chrome://extensions and retry.");
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"]
  });

  const listenerNow = await pingTabListener(tabId);
  if (!listenerNow) {
    throw new Error("Could not attach Moodle helper script to this tab. Reload the tab once and retry.");
  }
}

async function getCurrentGraderContext() {
  const tab = await getActiveTab();
  if (!tab?.id || !isMoodleGraderUrl(tab.url)) {
    setMessage("Open Moodle grader page first.");
    studentRguIdInput.value = "";
    studentUserIdInput.value = "";
    return null;
  }

  try {
    await ensureTabSpeechBridge(tab.id);
    const response = await chrome.tabs.sendMessage(tab.id, { type: "MQG_GET_CONTEXT" });
    if (!response?.ok) {
      setMessage(response?.error || "Could not read student details from page.", true);
      return null;
    }

    const nextStudentUserId = response.userId || "";
    const hasStudentChanged =
      Boolean(lastContextStudentUserId) &&
      Boolean(nextStudentUserId) &&
      lastContextStudentUserId !== nextStudentUserId;

    studentRguIdInput.value = response.rguId || "";
    studentUserIdInput.value = nextStudentUserId;

    if (hasStudentChanged) {
      finalTranscript = "";
      feedbackInput.value = "";
    }

    lastContextStudentUserId = nextStudentUserId;
    return response;
  } catch (error) {
    setMessage(error?.message || "Could not connect to grader page.", true);
    return null;
  }
}

function createSpeechRecognition() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    setMessage("Speech recognition not supported in this browser.", true);
    return null;
  }

  const instance = new SpeechRecognition();
  instance.lang = "en-GB";
  instance.interimResults = true;
  instance.continuous = true;
  instance.maxAlternatives = 1;

  instance.onstart = () => {
    applySpeechUiState(true);
  };

  instance.onresult = (event) => {
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const text = normalizeTranscript(event.results[i][0].transcript);
      if (!text) {
        continue;
      }

      if (event.results[i].isFinal) {
        appendFeedbackText(text);
      }
    }
  };

  instance.onerror = (event) => {
    applySpeechUiState(false);
    if (event.error === "aborted") {
      return;
    }

    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      shouldKeepListening = false;
      clearRestartTimer();
      setMessage("Popup mic blocked. Switching to Moodle tab mic mode...", true);
      tryStartTabSpeech();
      return;
    }
    if (event.error === "no-speech") {
      if (!shouldKeepListening) {
        setMessage("No speech detected. Try again and speak after starting.", true);
      }
      return;
    }
    shouldKeepListening = false;
    clearRestartTimer();
    setMessage(`Voice error: ${event.error}`, true);
  };

  instance.onend = () => {
    applySpeechUiState(false);

    if (!shouldKeepListening) {
      clearRestartTimer();
      return;
    }

    clearRestartTimer();
    restartTimer = window.setTimeout(() => {
      try {
        recognition.start();
      } catch (_) {
        /* browser may still be ending previous session; next loop will retry */
      }
    }, 250);
  };

  return instance;
}

async function ensureMicPermissionIfAvailable() {
  try {
    if (navigator.permissions?.query) {
      const status = await navigator.permissions.query({ name: "microphone" });
      if (status.state === "denied") {
        setMessage("Microphone permission is denied for this popup context.", true);
      }
    }
  } catch (_) {
    /* ignore permissions API errors */
  }

  try {
    if (navigator.mediaDevices?.getUserMedia) {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
    }
  } catch (_) {
    /* keep going; speech API can still work */
  }
}

async function run() {
  const grade = gradeInput.value.trim();
  const feedback = feedbackInput.value.trim();
  const autoSubmit = autoSubmitInput.checked;
  const rubricGrades = getRubricGradeValues();

  if (!grade && !feedback) {
    setMessage("Enter at least a grade or feedback.", true);
    return;
  }

  const tab = await getActiveTab();
  if (!tab?.id || !isMoodleGraderUrl(tab.url)) {
    setMessage("Open the Moodle grader page first.", true);
    return;
  }

  await ensureTabSpeechBridge(tab.id);
  const response = await chrome.tabs.sendMessage(tab.id, {
    type: "MQG_APPLY_GRADE",
    grade,
    feedback,
    autoSubmit
  });

  if (!response?.ok) {
    setMessage(response?.error || "Could not apply values on page.", true);
    return;
  }

  const workflowInfo = response.workflowValue ? ` Workflow: ${response.workflowValue}.` : "";

  if (autoSubmit) {
    try {
      await appendRowToGoogleSheet({
        timestamp: new Date().toISOString(),
        studentRguId: studentRguIdInput.value.trim(),
        studentUserId: studentUserIdInput.value.trim(),
        finalGrade: grade,
        workflowState: response.workflowValue || "",
        rubric1: rubricGrades[0] || "",
        rubric2: rubricGrades[1] || "",
        rubric3: rubricGrades[2] || "",
        rubric4: rubricGrades[3] || "",
        rubric5: rubricGrades[4] || "",
        rubric6: rubricGrades[5] || "",
        rubric7: rubricGrades[6] || "",
        feedback
      });
    } catch (error) {
      setMessage(`Saved on Moodle, but sheet log failed: ${error.message}`, true);
      return;
    }
  }

  setMessage(
    autoSubmit
      ? `Saved successfully on current page.${workflowInfo}`
      : `Values filled on current page.${workflowInfo}`
  );
}

toggleMicBtn.addEventListener("click", async () => {
  if (speechMode === "tab") {
    await tryStartTabSpeech();
    return;
  }

  if (!recognition) {
    recognition = createSpeechRecognition();
    if (!recognition) {
      return;
    }
  }

  if (listening) {
    shouldKeepListening = false;
    clearRestartTimer();
    recognition.stop();
    return;
  }

  setMessage("");
  await ensureMicPermissionIfAvailable();

  try {
    speechMode = "popup";
    finalTranscript = "";
    feedbackInput.value = "";
    shouldKeepListening = true;
    clearRestartTimer();
    recognition.start();
  } catch (error) {
    shouldKeepListening = false;
    setMessage(`Could not start voice recognition: ${error?.message || "unknown error"}`, true);
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type !== "MQG_TAB_SPEECH_UPDATE") {
    return;
  }

  if (message.status === "listening" && typeof message.text === "string") {
    speechMode = "tab";
    if (message.appendText) {
      appendFeedbackText(message.appendText);
    }
    applySpeechUiState(true);
    return;
  }

  if (message.status === "listening" && typeof message.appendText === "string") {
    speechMode = "tab";
    appendFeedbackText(message.appendText);
    applySpeechUiState(true);
    return;
  }

  if (message.status === "idle") {
    applySpeechUiState(false);
    return;
  }

  if (message.status === "recovering") {
    speechMode = "tab";
    micStatus.textContent = "Reconnecting mic...";
    return;
  }

  if (message.status === "error") {
    applySpeechUiState(false);
    const err = message.error || "unknown";
    if (err === "network" || err === "no-speech") {
      setMessage("Tab mic connection dropped briefly. Auto-recovering...", true);
      return;
    }
    setMessage(`Tab voice error: ${err}`, true);
  }
});

runBtn.addEventListener("click", () => {
  run().catch((error) => {
    setMessage(`Failed: ${error.message}`, true);
  });
});

sheetWebhookUrlInput.addEventListener("change", () => {
  saveSheetWebhookUrl().catch(() => {
    setMessage("Could not save sheet webhook URL.", true);
  });
});

rubricInputs.forEach(({ el }) => {
  if (el) {
    el.addEventListener("change", refreshCalculatedGrade);
  }
});

getCurrentGraderContext().catch(() => {
  /* no-op */
});

window.setInterval(() => {
  getCurrentGraderContext().catch(() => {
    /* no-op */
  });
}, 2000);

refreshCalculatedGrade();
loadSheetWebhookUrl().catch(() => {
  /* no-op */
});
