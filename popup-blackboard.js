const bbUowIdInput = document.getElementById("bbUowId");
const bbUserIdInput = document.getElementById("bbUserId");
const bbMarkInput = document.getElementById("bbMark");
const bbFeedbackInput = document.getElementById("bbFeedback");
const bbAutoSaveInput = document.getElementById("bbAutoSave");
const bbRunBtn = document.getElementById("bbRun");
const bbReloadSheetBtn = document.getElementById("bbReloadSheet");
const bbStartAutoBtn = document.getElementById("bbStartAuto");
const bbStopAutoBtn = document.getElementById("bbStopAuto");
const bbStartRecheckBtn = document.getElementById("bbStartRecheck");
const bbStopRecheckBtn = document.getElementById("bbStopRecheck");
const bbAutoPauseSecInput = document.getElementById("bbAutoPauseSec");
const bbMessageEl = document.getElementById("bbMessage");
const bbSheetWebhookUrlInput = document.getElementById("bbSheetWebhookUrl");

let lastContextUowId = "";
let lastSheetLookupKey = "";
let bbBridgeTabId = null;
let bbBridgeFrameId = null;

function setBbMessage(text, isError = false) {
  bbMessageEl.textContent = text;
  bbMessageEl.classList.toggle("error", isError);
}

function isBlackboardGraderUrl(url) {
  if (!url) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return (
      parsed.origin === "https://learning.westminster.ac.uk" &&
      (parsed.pathname.includes("/flexible-attempt-grading") ||
        parsed.pathname.includes("/outline/assessment/"))
    );
  } catch (_) {
    return false;
  }
}

function normalizeUowId(value) {
  return String(value || "").replace(/\D/g, "");
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0];
}

function getWebhookUrlFromInput() {
  return bbSheetWebhookUrlInput.value.trim();
}

async function loadBbSheetWebhookUrl() {
  const data = await chrome.storage.local.get(["bbSheetWebhookUrl", "sheetWebhookUrl"]);
  bbSheetWebhookUrlInput.value = data.bbSheetWebhookUrl || data.sheetWebhookUrl || "";
}

async function saveBbSheetWebhookUrl() {
  const url = getWebhookUrlFromInput();
  await chrome.storage.local.set({ bbSheetWebhookUrl: url });
}

async function lookupMarksFromSheet(uowId) {
  const webhookUrl = getWebhookUrlFromInput();
  if (!webhookUrl) {
    throw new Error("Paste your Apps Script web app URL under Google Sheet lookup.");
  }

  const normalizedId = normalizeUowId(uowId);
  if (!normalizedId) {
    throw new Error("UoW ID not detected on this Blackboard page.");
  }

  const response = await chrome.runtime.sendMessage({
    type: "BBG_SHEET_LOOKUP",
    webhookUrl,
    uowId: normalizedId
  });

  if (chrome.runtime.lastError) {
    throw new Error(chrome.runtime.lastError.message || "Could not reach extension background.");
  }
  if (!response?.ok) {
    throw new Error(response?.error || "No row found for this UoW ID.");
  }

  return {
    mark: response.mark ?? "",
    feedback: response.feedback ?? ""
  };
}

async function refreshMarkAndFeedbackFromSheet(force = false) {
  const uowId = bbUowIdInput.value.trim();
  const webhookUrl = getWebhookUrlFromInput();

  if (!webhookUrl) {
    return;
  }

  if (!uowId) {
    setBbMessage("UoW ID not found on page yet. Open a student attempt first.", true);
    return;
  }

  const lookupKey = `${webhookUrl}|${uowId}`;
  if (!force && lookupKey === lastSheetLookupKey) {
    return;
  }

  setBbMessage(`Looking up UoW ID ${uowId} in sheet...`);

  try {
    const sheetData = await lookupMarksFromSheet(uowId);
    bbMarkInput.value = String(sheetData.mark ?? "");
    bbFeedbackInput.value = String(sheetData.feedback ?? "");
    lastSheetLookupKey = lookupKey;
    setBbMessage(`Loaded mark (${bbMarkInput.value || "—"}) and feedback for UoW ID ${uowId}.`);
  } catch (error) {
    setBbMessage(error.message, true);
  }
}

async function ensureBbContentScript(tabId) {
  const response = await chrome.runtime.sendMessage({
    type: "BBG_ENSURE_BRIDGE",
    tabId
  });

  if (chrome.runtime.lastError) {
    throw new Error(chrome.runtime.lastError.message || "Could not reach extension background.");
  }
  if (!response?.ok) {
    throw new Error(
      response?.error ||
        "Could not attach Blackboard helper script. Open a student attempt, reload the tab, and retry."
    );
  }

  bbBridgeTabId = tabId;
  bbBridgeFrameId = response.frameId;
}

function sendBbTabMessage(tabId, payload) {
  const options = bbBridgeFrameId != null ? { frameId: bbBridgeFrameId } : {};
  return chrome.tabs.sendMessage(tabId, payload, options);
}

async function getCurrentBlackboardContext() {
  const tab = await getActiveTab();
  if (!tab?.id || !isBlackboardGraderUrl(tab.url)) {
    setBbMessage("Open a Blackboard flexible-attempt-grading page first.", true);
    bbUowIdInput.value = "";
    bbUserIdInput.value = "";
    return null;
  }

  try {
    await ensureBbContentScript(tab.id);
    const response = await sendBbTabMessage(tab.id, { type: "BBG_GET_CONTEXT" });
    if (!response?.ok) {
      setBbMessage(response?.error || "Could not read student details from page.", true);
      return null;
    }

    const nextUowId = response.uowId || "";
    const studentChanged = lastContextUowId !== nextUowId;

    bbUowIdInput.value = nextUowId;
    bbUserIdInput.value = response.userId || "";

    if (!nextUowId) {
      if (!lastContextUowId) {
        setBbMessage("Could not read UoW ID from page (expected text like ID: w1953256).", true);
      }
      return response;
    }

    if (studentChanged) {
      lastSheetLookupKey = "";
      bbMarkInput.value = "";
      bbFeedbackInput.value = "";
    }

    lastContextUowId = nextUowId;

    if (getWebhookUrlFromInput()) {
      await refreshMarkAndFeedbackFromSheet(studentChanged);
    } else if (!getWebhookUrlFromInput() && studentChanged) {
      setBbMessage("Paste your Apps Script /exec URL below to load mark and feedback.");
    }

    return response;
  } catch (error) {
    setBbMessage(error?.message || "Could not connect to Blackboard page.", true);
    return null;
  }
}

async function runBlackboardApply() {
  const mark = bbMarkInput.value.trim();
  const feedback = bbFeedbackInput.value.trim();
  const autoSubmit = bbAutoSaveInput.checked;

  if (!mark && !feedback) {
    setBbMessage("Enter at least a mark or feedback (or load from sheet first).", true);
    return;
  }

  const tab = await getActiveTab();
  if (!tab?.id || !isBlackboardGraderUrl(tab.url)) {
    setBbMessage("Open a Blackboard grading page first.", true);
    return;
  }

  await ensureBbContentScript(tab.id);
  const response = await sendBbTabMessage(tab.id, {
    type: "BBG_APPLY_GRADE",
    mark,
    feedback,
    autoSubmit
  });

  if (!response?.ok) {
    setBbMessage(response?.error || "Could not apply values on page.", true);
    return;
  }

  setBbMessage(
    autoSubmit
      ? "Mark committed (Enter) and feedback saved on Blackboard."
      : "Mark and feedback filled on Blackboard page."
  );
}

bbRunBtn.addEventListener("click", () => {
  runBlackboardApply().catch((error) => {
    setBbMessage(`Failed: ${error.message}`, true);
  });
});

bbReloadSheetBtn.addEventListener("click", () => {
  refreshMarkAndFeedbackFromSheet(true).catch((error) => {
    setBbMessage(error.message, true);
  });
});

async function onWebhookUrlChanged() {
  await saveBbSheetWebhookUrl();
  lastSheetLookupKey = "";
  await refreshMarkAndFeedbackFromSheet(true);
}

bbSheetWebhookUrlInput.addEventListener("change", () => {
  onWebhookUrlChanged().catch(() => {
    setBbMessage("Could not save or load from sheet.", true);
  });
});

bbSheetWebhookUrlInput.addEventListener("blur", () => {
  onWebhookUrlChanged().catch(() => {
    /* ignore */
  });
});

function setAutoButtonsRunning(running) {
  bbStartAutoBtn.hidden = running;
  bbStopAutoBtn.hidden = !running;
}

function setRecheckButtonsRunning(running) {
  bbStartRecheckBtn.hidden = running;
  bbStopRecheckBtn.hidden = !running;
}

async function startAutoGrading() {
  const tab = await getActiveTab();
  if (!tab?.id || !isBlackboardGraderUrl(tab.url)) {
    setBbMessage("Open a Blackboard grading page first.", true);
    return;
  }

  const webhookUrl = getWebhookUrlFromInput();
  if (!webhookUrl) {
    setBbMessage("Paste your Apps Script /exec URL under Google Sheet lookup first.", true);
    return;
  }

  await saveBbSheetWebhookUrl();
  await ensureBbContentScript(tab.id);

  const pauseSec = Math.max(0, Number(bbAutoPauseSecInput.value) || 2);
  setAutoButtonsRunning(true);
  setBbMessage("Auto grading started. Watch the page — overlay shows progress. You can close this popup.");

  const response = await sendBbTabMessage(tab.id, {
    type: "BBG_START_AUTO_RUN",
    webhookUrl,
    autoSubmit: bbAutoSaveInput.checked,
    delayAfterApplyMs: pauseSec * 1000,
    delayAfterNextMs: 800
  });

  if (!response?.ok) {
    setAutoButtonsRunning(false);
    setBbMessage(response?.error || "Could not start auto grading.", true);
    return;
  }

  setBbMessage("Auto grading running on the page. Close this popup if you like — use Stop on the overlay to end.");
}

async function stopAutoGradingFromPopup() {
  const tab = await getActiveTab();
  if (!tab?.id) {
    return;
  }
  try {
    await sendBbTabMessage(tab.id, { type: "BBG_STOP_AUTO_RUN" });
    setBbMessage("Stop requested.");
  } catch (_) {
    setBbMessage("Could not reach Blackboard tab.", true);
  }
  setAutoButtonsRunning(false);
}

function formatRecheckIssuesForPopup(mismatches, absentInSheet) {
  const parts = [];
  if (mismatches?.length) {
    const lines = mismatches.map((item) => {
      const name = item.studentName || "Unknown name";
      return `• ${name} (UoW ${item.uowId}): sheet ${item.sheetMark || "—"}, BB ${item.bbMark || "—"}`;
    });
    parts.push(`Mark mismatches (${mismatches.length}):\n${lines.join("\n")}`);
  }
  if (absentInSheet?.length) {
    const lines = absentInSheet.map((student) => {
      const name = student.studentName || "Unknown name";
      return `• ${name} (UoW ${student.uowId})`;
    });
    parts.push(`No sheet row (${absentInSheet.length}):\n${lines.join("\n")}`);
  }
  return parts.length ? `\n\n${parts.join("\n\n")}` : "";
}

async function syncRunStatusFromTab() {
  const tab = await getActiveTab();
  if (!tab?.id || !isBlackboardGraderUrl(tab.url)) {
    setAutoButtonsRunning(false);
    setRecheckButtonsRunning(false);
    return;
  }
  try {
    const autoStatus = await sendBbTabMessage(tab.id, { type: "BBG_GET_AUTO_STATUS" });
    if (autoStatus?.running) {
      setAutoButtonsRunning(true);
      if (autoStatus.statusText) {
        setBbMessage(autoStatus.statusText);
      }
    } else {
      setAutoButtonsRunning(false);
    }

    const recheckStatus = await sendBbTabMessage(tab.id, { type: "BBG_GET_RECHECK_STATUS" });
    if (recheckStatus?.running) {
      setRecheckButtonsRunning(true);
      if (recheckStatus.statusText) {
        setBbMessage(recheckStatus.statusText);
      }
    } else {
      setRecheckButtonsRunning(false);
    }
  } catch (_) {
    /* tab may not have script yet */
  }
}

bbStartAutoBtn.addEventListener("click", () => {
  startAutoGrading().catch((error) => {
    setAutoButtonsRunning(false);
    setBbMessage(`Auto grade failed: ${error.message}`, true);
  });
});

bbStopAutoBtn.addEventListener("click", () => {
  stopAutoGradingFromPopup().catch(() => {
    /* no-op */
  });
});

async function startRecheck() {
  const tab = await getActiveTab();
  if (!tab?.id || !isBlackboardGraderUrl(tab.url)) {
    setBbMessage("Open a Blackboard grading page first.", true);
    return;
  }

  const webhookUrl = getWebhookUrlFromInput();
  if (!webhookUrl) {
    setBbMessage("Paste your Apps Script /exec URL under Google Sheet lookup first.", true);
    return;
  }

  await saveBbSheetWebhookUrl();
  await ensureBbContentScript(tab.id);

  setRecheckButtonsRunning(true);
  setBbMessage("Accuracy recheck started. Open the first student in the list, then watch the overlay.");

  const response = await sendBbTabMessage(tab.id, {
    type: "BBG_START_RECHECK",
    webhookUrl,
    delayAfterNextMs: 800,
    delayBetweenStudentsMs: 600
  });

  if (!response?.ok) {
    setRecheckButtonsRunning(false);
    setBbMessage(response?.error || "Could not start recheck.", true);
    return;
  }

  setBbMessage("Recheck running on the page. It only reads marks — nothing is changed.");
}

async function stopRecheckFromPopup() {
  const tab = await getActiveTab();
  if (!tab?.id) {
    return;
  }
  try {
    await sendBbTabMessage(tab.id, { type: "BBG_STOP_RECHECK" });
    setBbMessage("Recheck stop requested.");
  } catch (_) {
    setBbMessage("Could not reach Blackboard tab.", true);
  }
  setRecheckButtonsRunning(false);
}

bbStartRecheckBtn.addEventListener("click", () => {
  startRecheck().catch((error) => {
    setRecheckButtonsRunning(false);
    setBbMessage(`Recheck failed: ${error.message}`, true);
  });
});

bbStopRecheckBtn.addEventListener("click", () => {
  stopRecheckFromPopup().catch(() => {
    /* no-op */
  });
});

function formatAbsentStudentsForPopup(absentStudents) {
  if (!absentStudents?.length) {
    return "";
  }
  const lines = absentStudents.map((student) => {
    const name = student.studentName || "Unknown name";
    return `• ${name} (UoW ${student.uowId})`;
  });
  return `\n\nAbsent — no sheet row (${absentStudents.length}):\n${lines.join("\n")}`;
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "BBG_AUTO_PROGRESS") {
    if (message.running) {
      setAutoButtonsRunning(true);
    }
    if (message.statusText) {
      const absentSuffix = message.running ? "" : formatAbsentStudentsForPopup(message.absentStudents);
      setBbMessage(`${message.statusText}${absentSuffix}`, Boolean(message.stopRequested));
    }
    if (!message.running) {
      setAutoButtonsRunning(false);
    }
    return;
  }

  if (message?.type === "BBG_RECHECK_PROGRESS") {
    if (message.running) {
      setRecheckButtonsRunning(true);
    }
    if (message.statusText) {
      const issuesSuffix = message.running
        ? ""
        : formatRecheckIssuesForPopup(message.mismatches, message.absentInSheet);
      setBbMessage(`${message.statusText}${issuesSuffix}`, Boolean(message.stopRequested));
    }
    if (!message.running) {
      setRecheckButtonsRunning(false);
    }
  }
});

getCurrentBlackboardContext().catch(() => {
  /* no-op */
});

window.setInterval(() => {
  getCurrentBlackboardContext().catch(() => {
    /* no-op */
  });
}, 2000);

loadBbSheetWebhookUrl()
  .then(() => {
    if (getWebhookUrlFromInput()) {
      return refreshMarkAndFeedbackFromSheet(true);
    }
    return undefined;
  })
  .then(() => syncRunStatusFromTab())
  .catch(() => {
    /* no-op */
  });
