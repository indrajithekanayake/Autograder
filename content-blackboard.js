if (globalThis.__bbgQuickGraderInitialized) {
  /* This frame was already initialized (manifest + inject, or inject twice). */
} else {
  globalThis.__bbgQuickGraderInitialized = true;
  initBlackboardQuickGrader();
}

function initBlackboardQuickGrader() {

function extractUowIdFromText(text) {
  const match = String(text || "").match(/ID:\s*w?(\d{6,8})/i);
  return match ? match[1] : "";
}

function bbDelay(ms) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function getBlackboardPageContext() {
  const url = new URL(window.location.href);
  return {
    userId: (url.searchParams.get("userId") || "").replace(/^_+|_+$/g, ""),
    attemptId: (url.searchParams.get("attemptId") || "").replace(/^_+|_+$/g, ""),
    contentId: (url.searchParams.get("contentId") || "").replace(/^_+|_+$/g, ""),
    courseId: (url.searchParams.get("courseId") || "").replace(/^_+|_+$/g, "")
  };
}

function getBlackboardStudentDetails() {
  const page = getBlackboardPageContext();
  let uowId = "";

  const subtitleNodes = document.querySelectorAll("h6, span, p, div");
  for (const node of subtitleNodes) {
    const found = extractUowIdFromText(node.textContent || "");
    if (found) {
      uowId = found;
      break;
    }
  }

  let studentName = "";
  const nameNode = document.querySelector("h1 bdi, .makeStylesuserName-0-2-36556 bdi, .makeStylesuserName-0-2-36556");
  if (nameNode) {
    studentName = (nameNode.textContent || "").trim();
  }

  return {
    userId: page.userId,
    uowId,
    studentName,
    attemptId: page.attemptId
  };
}

function setNativeInputValue(el, value) {
  const text = String(value);
  const descriptor = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value"
  );
  if (descriptor?.set) {
    descriptor.set.call(el, text);
  } else {
    el.value = text;
  }
}

function dispatchKeyboardKey(el, key, keyCode) {
  const init = {
    key,
    code: key,
    keyCode,
    which: keyCode,
    bubbles: true,
    cancelable: true,
    view: window
  };
  el.dispatchEvent(new KeyboardEvent("keydown", init));
  el.dispatchEvent(new KeyboardEvent("keypress", init));
  el.dispatchEvent(new KeyboardEvent("keyup", init));
}

function dispatchEnterKey(el) {
  dispatchKeyboardKey(el, "Enter", 13);
}

async function activateBlackboardMarkInput(markInput) {
  const pill = markInput.closest(".pill, [data-testid='attempt-grade-pill']");
  if (pill) {
    pill.click();
    await bbDelay(200);
  }

  markInput.focus();
  markInput.click();
  markInput.removeAttribute("readonly");
  await bbDelay(100);
}

async function commitBlackboardMark(markInput, mark) {
  if (!markInput || mark === "" || mark == null) {
    return false;
  }

  const wanted = String(mark).trim();
  await activateBlackboardMarkInput(markInput);

  markInput.select?.();
  setNativeInputValue(markInput, wanted);
  markInput.dispatchEvent(new Event("input", { bubbles: true }));
  markInput.dispatchEvent(new Event("change", { bubbles: true }));

  dispatchEnterKey(markInput);
  await bbDelay(450);

  if (String(markInput.value || "").trim() !== wanted) {
    dispatchEnterKey(markInput);
    await bbDelay(350);
  }

  markInput.dispatchEvent(new Event("blur", { bubbles: true }));
  document.body?.click();
  await bbDelay(300);

  return true;
}

function findBlackboardMarkInput() {
  return (
    document.querySelector(
      '[analytics-id="attemptGrading.students.userWithAttemptHeader.attemptGradePill.gradePill.gradableContent.input"]'
    ) ||
    document.querySelector('[data-testid="attempt-grade-pill"] input[type="text"], [data-testid="attempt-grade-pill"] input')
  );
}

function getBlackboardMarkFromPage() {
  const markInput = findBlackboardMarkInput();
  if (!markInput) {
    return "";
  }
  return String(markInput.value ?? "").trim();
}

function normalizeMarkForCompare(mark) {
  const text = String(mark ?? "").trim();
  if (!text) {
    return "";
  }
  const numeric = Number(text);
  if (!Number.isNaN(numeric)) {
    return String(numeric);
  }
  return text;
}

function marksAreEqual(expected, actual) {
  const left = normalizeMarkForCompare(expected);
  const right = normalizeMarkForCompare(actual);
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  const leftNum = Number(left);
  const rightNum = Number(right);
  if (!Number.isNaN(leftNum) && !Number.isNaN(rightNum)) {
    return Math.abs(leftNum - rightNum) < 0.001;
  }
  return false;
}

function findBlackboardFeedbackEditor() {
  return document.querySelector("#bb-editor-textbox");
}

function findBlackboardFeedbackEditButton() {
  return (
    document.querySelector(
      '[data-analytics-id="attemptGrading.page.body.overallFeedback.editOverallFeedback.content.edit"]'
    ) ||
    document.querySelector(".js-edit-feedback-icon") ||
    document.querySelector('button[aria-label="Edit overall feedback"]')
  );
}

function findBlackboardSaveButton() {
  return document.querySelector('[data-analytics-id="attemptGrading.page.body.overallFeedback.saveButton"]');
}

function isBlackboardFeedbackReadOnly() {
  const editor = findBlackboardFeedbackEditor();
  if (!editor) {
    return false;
  }

  if (editor.getAttribute("contenteditable") === "false") {
    return true;
  }

  const container = editor.closest(".bb-editor-container, .ql-container");
  return Boolean(
    container?.classList.contains("is-read-only") ||
    container?.classList.contains("ql-disabled")
  );
}

async function ensureOverallFeedbackPanelOpen() {
  const toggle = document.querySelector(
    '#overall-feedback-button, [data-analytics-id="attemptGrading.bodyToolbar.panel.overall-feedback.summary"]'
  );
  if (toggle?.getAttribute("aria-expanded") === "false") {
    toggle.click();
    await bbDelay(350);
  }
}

async function ensureBlackboardFeedbackEditable() {
  await ensureOverallFeedbackPanelOpen();

  if (!isBlackboardFeedbackReadOnly()) {
    return true;
  }

  const editButton = findBlackboardFeedbackEditButton();
  if (!editButton) {
    return false;
  }

  editButton.click();
  await bbDelay(400);

  const started = Date.now();
  while (Date.now() - started < 8000) {
    const editor = findBlackboardFeedbackEditor();
    if (editor?.getAttribute("contenteditable") === "true") {
      return true;
    }
    if (editor && !isBlackboardFeedbackReadOnly()) {
      return true;
    }
    await bbDelay(200);
  }

  return false;
}

async function waitForEditableFeedbackEditor(timeoutMs = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const editor = findBlackboardFeedbackEditor();
    if (editor && !isBlackboardFeedbackReadOnly()) {
      return editor;
    }
    await bbDelay(200);
  }
  return null;
}

function setBlackboardFeedback(feedback) {
  const editable = findBlackboardFeedbackEditor();
  if (!editable || isBlackboardFeedbackReadOnly()) {
    return false;
  }

  editable.focus();
  editable.innerHTML = "";
  const paragraph = document.createElement("p");
  paragraph.textContent = feedback;
  editable.appendChild(paragraph);
  editable.dispatchEvent(new Event("input", { bubbles: true }));
  editable.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

async function waitForBlackboardControls({ needsMark = false, needsFeedback = false } = {}) {
  const started = Date.now();
  while (Date.now() - started < 15000) {
    const markInput = !needsMark || findBlackboardMarkInput();
    const feedbackReady =
      !needsFeedback ||
      findBlackboardFeedbackEditor() ||
      findBlackboardFeedbackEditButton();

    if (markInput && feedbackReady) {
      return {
        markInput: needsMark ? findBlackboardMarkInput() : null
      };
    }

    await bbDelay(300);
  }

  return null;
}

function clickBlackboardSaveButton(saveButton) {
  if (!saveButton) {
    return;
  }
  if (saveButton.disabled) {
    saveButton.removeAttribute("disabled");
    saveButton.classList.remove("MuiButtondisabled-0-2-2847", "MuiButtonBasedisabled-0-2-2048");
  }
  saveButton.click();
}

function getStudentNavigationKey(details) {
  return `${details.userId || ""}|${details.uowId || ""}`;
}

function findNextStudentButton() {
  return document.querySelector(
    '[data-analytics-id="attemptGrading.studentNavigation.nextStudent"], a[aria-label="Next Student"]'
  );
}

function isNextStudentAvailable() {
  const nextButton = findNextStudentButton();
  if (!nextButton) {
    return false;
  }
  if (nextButton.disabled) {
    return false;
  }
  if (nextButton.getAttribute("aria-disabled") === "true") {
    return false;
  }
  if (nextButton.getAttribute("aria-hidden") === "true") {
    return false;
  }
  return true;
}

async function waitForNextStudentAvailable(timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (isRunStopRequested()) {
      return false;
    }
    if (isNextStudentAvailable()) {
      return true;
    }
    await bbDelay(400);
  }
  return false;
}

async function lookupMarksFromSheetWebhook(webhookUrl, uowId) {
  const response = await chrome.runtime.sendMessage({
    type: "BBG_SHEET_LOOKUP",
    webhookUrl,
    uowId
  });

  if (chrome.runtime.lastError) {
    throw new Error(chrome.runtime.lastError.message || "Could not reach extension background.");
  }
  if (!response?.ok) {
    const err = new Error(response?.error || "Sheet lookup failed.");
    if (response.notFound) {
      err.notFound = true;
    }
    throw err;
  }

  return {
    mark: response.mark ?? "",
    feedback: response.feedback ?? ""
  };
}

function isSheetRowMissingError(error) {
  if (error?.notFound) {
    return true;
  }
  const message = String(error?.message || error || "").toLowerCase();
  return message.includes("no row") || message.includes("no sheet row");
}

const autoRunState = {
  running: false,
  stopRequested: false,
  processedCount: 0,
  absentStudents: [],
  statusText: ""
};

const recheckState = {
  running: false,
  stopRequested: false,
  checkedCount: 0,
  matchCount: 0,
  mismatches: [],
  absentInSheet: [],
  statusText: ""
};

function isAnyRunActive() {
  return autoRunState.running || recheckState.running;
}

function isRunStopRequested() {
  return autoRunState.stopRequested || recheckState.stopRequested;
}

function sendAutoRunProgress(payload) {
  chrome.runtime.sendMessage({
    type: "BBG_AUTO_PROGRESS",
    ...payload
  }).catch(() => {
    /* popup may be closed */
  });
}

function sendRecheckProgress(payload) {
  chrome.runtime.sendMessage({
    type: "BBG_RECHECK_PROGRESS",
    ...payload
  }).catch(() => {
    /* popup may be closed */
  });
}

function ensureAutoRunOverlay() {
  let overlay = document.getElementById("bbg-auto-overlay");
  if (overlay) {
    overlay.style.bottom = "12px";
    overlay.style.left = "12px";
    overlay.style.top = "";
    overlay.style.right = "";
    return overlay;
  }

  overlay = document.createElement("div");
  overlay.id = "bbg-auto-overlay";
  overlay.innerHTML = `
    <style>
      #bbg-auto-overlay {
        position: fixed;
        bottom: 12px;
        left: 12px;
        z-index: 2147483646;
        width: 320px;
        padding: 12px 14px;
        border-radius: 10px;
        background: #1a1a1a;
        color: #f5f5f5;
        font: 13px/1.4 Arial, sans-serif;
        box-shadow: 0 8px 24px rgba(0,0,0,0.35);
      }
      #bbg-auto-overlay h2 {
        margin: 0 0 8px;
        font-size: 14px;
        font-weight: 600;
      }
      #bbg-auto-status {
        margin: 0 0 10px;
        min-height: 40px;
        white-space: pre-wrap;
      }
      #bbg-auto-count {
        margin: 0 0 10px;
        font-size: 12px;
        color: #b0b0b0;
      }
      #bbg-auto-absent,
      #bbg-auto-issues {
        margin: 0 0 10px;
        max-height: 160px;
        overflow-y: auto;
        font-size: 12px;
        white-space: pre-wrap;
      }
      #bbg-auto-absent {
        color: #f9ab00;
      }
      #bbg-auto-issues {
        color: #f28b82;
      }
      #bbg-auto-actions {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      #bbg-auto-stop,
      #bbg-auto-recheck {
        width: 100%;
        padding: 8px 10px;
        border: none;
        border-radius: 6px;
        font-weight: 600;
        cursor: pointer;
      }
      #bbg-auto-stop {
        background: #c5221f;
        color: #fff;
      }
      #bbg-auto-recheck {
        background: #1a73e8;
        color: #fff;
      }
      #bbg-auto-recheck[hidden] {
        display: none;
      }
    </style>
    <h2 id="bbg-overlay-title">Auto grading</h2>
    <p id="bbg-auto-count"></p>
    <p id="bbg-auto-absent" hidden></p>
    <p id="bbg-auto-issues" hidden></p>
    <p id="bbg-auto-status">Starting...</p>
    <div id="bbg-auto-actions">
      <button type="button" id="bbg-auto-recheck" hidden>Run accuracy recheck</button>
      <button type="button" id="bbg-auto-stop">Stop</button>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.querySelector("#bbg-auto-stop").addEventListener("click", () => {
    stopActiveRun("Stopped by user.");
  });
  overlay.querySelector("#bbg-auto-recheck").addEventListener("click", () => {
    startRecheckFromOverlay().catch((error) => {
      setRecheckStatus(`Recheck failed: ${error.message}`);
    });
  });
  return overlay;
}

function formatAbsentStudentLine(student) {
  const name = student.studentName || "Unknown name";
  return `• ${name} (UoW ${student.uowId})`;
}

function formatAbsentStudentsBlock(absentStudents) {
  if (!absentStudents.length) {
    return "";
  }
  const lines = absentStudents.map(formatAbsentStudentLine);
  return `Absent — no sheet row (${absentStudents.length}):\n${lines.join("\n")}`;
}

function setOverlayTitle(title) {
  const titleEl = document.getElementById("bbg-overlay-title");
  if (titleEl) {
    titleEl.textContent = title;
  }
}

function setOverlayRecheckButtonVisible(visible) {
  const btn = document.getElementById("bbg-auto-recheck");
  if (btn) {
    btn.hidden = !visible;
  }
}

function updateAutoRunOverlay(statusText, count, absentStudents = autoRunState.absentStudents) {
  const overlay = ensureAutoRunOverlay();
  setOverlayTitle("Auto grading");
  const statusEl = overlay.querySelector("#bbg-auto-status");
  const countEl = overlay.querySelector("#bbg-auto-count");
  const absentEl = overlay.querySelector("#bbg-auto-absent");
  const issuesEl = overlay.querySelector("#bbg-auto-issues");
  if (statusEl) {
    statusEl.textContent = statusText;
  }
  if (countEl) {
    countEl.textContent = `Students graded: ${count} · Absent skipped: ${absentStudents.length}`;
  }
  if (absentEl) {
    if (absentStudents.length) {
      absentEl.hidden = false;
      absentEl.textContent = formatAbsentStudentsBlock(absentStudents);
    } else {
      absentEl.hidden = true;
      absentEl.textContent = "";
    }
  }
  if (issuesEl) {
    issuesEl.hidden = true;
    issuesEl.textContent = "";
  }
}

function formatMismatchLine(item) {
  const name = item.studentName || "Unknown name";
  return `• ${name} (UoW ${item.uowId}): sheet ${item.sheetMark || "—"}, BB ${item.bbMark || "—"}`;
}

function formatRecheckIssuesBlock(mismatches, absentInSheet) {
  const parts = [];
  if (mismatches.length) {
    const lines = mismatches.map(formatMismatchLine);
    parts.push(`Mark mismatches (${mismatches.length}):\n${lines.join("\n")}`);
  }
  if (absentInSheet.length) {
    parts.push(formatAbsentStudentsBlock(absentInSheet).replace("Absent —", "No sheet row —"));
  }
  return parts.join("\n\n");
}

function updateRecheckOverlay(statusText) {
  const overlay = ensureAutoRunOverlay();
  setOverlayTitle("Accuracy recheck");
  setOverlayRecheckButtonVisible(false);
  const statusEl = overlay.querySelector("#bbg-auto-status");
  const countEl = overlay.querySelector("#bbg-auto-count");
  const absentEl = overlay.querySelector("#bbg-auto-absent");
  const issuesEl = overlay.querySelector("#bbg-auto-issues");
  const issueCount = recheckState.mismatches.length + recheckState.absentInSheet.length;
  if (statusEl) {
    statusEl.textContent = statusText;
  }
  if (countEl) {
    countEl.textContent =
      `Checked: ${recheckState.checkedCount} · Matches: ${recheckState.matchCount} · Issues: ${issueCount}`;
  }
  if (absentEl) {
    absentEl.hidden = true;
    absentEl.textContent = "";
  }
  if (issuesEl) {
    if (issueCount) {
      issuesEl.hidden = false;
      issuesEl.textContent = formatRecheckIssuesBlock(
        recheckState.mismatches,
        recheckState.absentInSheet
      );
    } else {
      issuesEl.hidden = true;
      issuesEl.textContent = "";
    }
  }
}

function removeAutoRunOverlay() {
  document.getElementById("bbg-auto-overlay")?.remove();
}

function setAutoRunStatus(statusText) {
  autoRunState.statusText = statusText;
  updateAutoRunOverlay(statusText, autoRunState.processedCount, autoRunState.absentStudents);
  sendAutoRunProgress({
    running: autoRunState.running,
    stopRequested: autoRunState.stopRequested,
    processedCount: autoRunState.processedCount,
    absentStudents: autoRunState.absentStudents,
    statusText
  });
}

function recordAbsentStudent(details) {
  const entry = {
    uowId: details.uowId,
    studentName: details.studentName || "",
    userId: details.userId || ""
  };
  const alreadyListed = autoRunState.absentStudents.some((item) => item.uowId === entry.uowId);
  if (!alreadyListed) {
    autoRunState.absentStudents.push(entry);
  }
}

function buildAutoRunFinishedMessage(reason) {
  let message = `Finished. Graded ${autoRunState.processedCount} student(s).`;
  if (reason) {
    message += `\n\nReason: ${reason}`;
  }
  if (autoRunState.absentStudents.length) {
    message += `\n\n${formatAbsentStudentsBlock(autoRunState.absentStudents)}`;
  }
  message += "\n\nUse Run accuracy recheck below (or in the popup) to verify marks against the sheet.";
  return message;
}

function setRecheckStatus(statusText) {
  recheckState.statusText = statusText;
  updateRecheckOverlay(statusText);
  sendRecheckProgress({
    running: recheckState.running,
    stopRequested: recheckState.stopRequested,
    checkedCount: recheckState.checkedCount,
    matchCount: recheckState.matchCount,
    mismatches: recheckState.mismatches,
    absentInSheet: recheckState.absentInSheet,
    statusText
  });
}

function recordRecheckAbsentInSheet(details) {
  const entry = {
    uowId: details.uowId,
    studentName: details.studentName || "",
    userId: details.userId || ""
  };
  if (!recheckState.absentInSheet.some((item) => item.uowId === entry.uowId)) {
    recheckState.absentInSheet.push(entry);
  }
}

function recordRecheckMismatch(details, sheetMark, bbMark) {
  const entry = {
    uowId: details.uowId,
    studentName: details.studentName || "",
    userId: details.userId || "",
    sheetMark: sheetMark || "—",
    bbMark: bbMark || "—"
  };
  if (!recheckState.mismatches.some((item) => item.uowId === entry.uowId)) {
    recheckState.mismatches.push(entry);
  }
}

function buildRecheckFinishedMessage(reason) {
  const issueCount = recheckState.mismatches.length + recheckState.absentInSheet.length;
  let message = `Recheck finished. Checked ${recheckState.checkedCount} student(s).`;
  message += ` ${recheckState.matchCount} match(es), ${issueCount} issue(s).`;
  if (reason) {
    message += `\n\nReason: ${reason}`;
  }
  if (issueCount) {
    message += `\n\n${formatRecheckIssuesBlock(recheckState.mismatches, recheckState.absentInSheet)}`;
  } else if (recheckState.checkedCount) {
    message += "\n\nAll checked marks match the sheet.";
  }
  return message;
}

async function getStoredWebhookUrl() {
  const data = await chrome.storage.local.get(["bbSheetWebhookUrl", "sheetWebhookUrl"]);
  return String(data.bbSheetWebhookUrl || data.sheetWebhookUrl || "").trim();
}

async function startRecheckFromOverlay() {
  if (isAnyRunActive()) {
    return;
  }
  const webhookUrl = await getStoredWebhookUrl();
  if (!webhookUrl) {
    throw new Error("Add your Apps Script webhook URL in the extension popup first.");
  }
  await runRecheckLoop({ webhookUrl });
}

function stopRecheck(reason) {
  recheckState.stopRequested = true;
  setRecheckStatus(reason || "Stopping recheck...");
}

function stopActiveRun(reason) {
  if (autoRunState.running) {
    stopAutoGrading(reason);
  }
  if (recheckState.running) {
    stopRecheck(reason);
  }
}

async function tryRecheckCurrentStudent(webhookUrl) {
  const details = getBlackboardStudentDetails();
  if (!details.uowId) {
    throw new Error("Could not read UoW ID on this page.");
  }

  const label = details.studentName || `UoW ${details.uowId}`;
  setRecheckStatus(`Checking ${label} (${details.uowId})...`);

  await waitForBlackboardControls({ needsMark: true, needsFeedback: false });
  const bbMark = getBlackboardMarkFromPage();

  let sheetData;
  try {
    sheetData = await lookupMarksFromSheetWebhook(webhookUrl, details.uowId);
  } catch (error) {
    if (isSheetRowMissingError(error)) {
      recordRecheckAbsentInSheet(details);
      recheckState.checkedCount += 1;
      setRecheckStatus(`No sheet row: ${label} (${details.uowId})`);
      return { issue: true, details };
    }
    throw error;
  }

  const sheetMark = String(sheetData.mark ?? "").trim();
  recheckState.checkedCount += 1;

  if (!sheetMark) {
    recordRecheckAbsentInSheet(details);
    setRecheckStatus(`Empty sheet mark: ${label} (${details.uowId})`);
    return { issue: true, details };
  }

  if (marksAreEqual(sheetMark, bbMark)) {
    recheckState.matchCount += 1;
    setRecheckStatus(`OK ${label}: ${bbMark || sheetMark} matches sheet`);
    return { issue: false, details };
  }

  recordRecheckMismatch(details, sheetMark, bbMark);
  setRecheckStatus(`Mismatch ${label}: sheet ${sheetMark}, BB ${bbMark || "—"}`);
  return { issue: true, details };
}

async function runRecheckLoop(options) {
  if (recheckState.running) {
    return { ok: false, error: "Accuracy recheck is already running." };
  }
  if (autoRunState.running) {
    return { ok: false, error: "Stop auto grading before starting a recheck." };
  }

  const webhookUrl = String(options?.webhookUrl || "").trim();
  if (!webhookUrl) {
    return { ok: false, error: "Add your Apps Script webhook URL in the extension popup first." };
  }

  const delayAfterNextMs = Number(options?.delayAfterNextMs) || 800;
  const delayBetweenStudentsMs = Number(options?.delayBetweenStudentsMs) || 600;

  recheckState.running = true;
  recheckState.stopRequested = false;
  recheckState.checkedCount = 0;
  recheckState.matchCount = 0;
  recheckState.mismatches = [];
  recheckState.absentInSheet = [];
  ensureAutoRunOverlay();
  setOverlayRecheckButtonVisible(false);
  setRecheckStatus("Accuracy recheck started on this student...");

  try {
    while (!recheckState.stopRequested) {
      await tryRecheckCurrentStudent(webhookUrl);
      await bbDelay(delayBetweenStudentsMs);

      if (recheckState.stopRequested) {
        break;
      }

      setRecheckStatus("Checking for next student...");
      const hasNext = await waitForNextStudentAvailable(document.hidden ? 30000 : 20000);
      if (!hasNext) {
        const reason = findNextStudentButton()
          ? "Next Student stayed disabled — likely last student in this BB list."
          : "Next Student control not found — end of list or grading panel still loading.";
        setRecheckStatus(buildRecheckFinishedMessage(reason));
        break;
      }

      const moved = await goToNextStudent(delayAfterNextMs, setRecheckStatus);
      if (!moved) {
        const hint = document.hidden
          ? "Tab was in background (Chrome slows timers). Keep this tab focused for long runs."
          : "Blackboard did not load the next attempt in time.";
        setRecheckStatus(
          `Stopped: ${hint}\n\n${buildRecheckFinishedMessage("Next student did not load in time.")}`
        );
        break;
      }
    }
  } catch (error) {
    setRecheckStatus(`Stopped: ${error.message}\n\n${buildRecheckFinishedMessage()}`);
  }

  if (!recheckState.statusText.startsWith("Stopped:") && !recheckState.statusText.includes("Reason:")) {
    setRecheckStatus(buildRecheckFinishedMessage("Recheck loop ended."));
  }

  recheckState.running = false;
  sendRecheckProgress({
    running: false,
    stopRequested: recheckState.stopRequested,
    checkedCount: recheckState.checkedCount,
    matchCount: recheckState.matchCount,
    mismatches: recheckState.mismatches,
    absentInSheet: recheckState.absentInSheet,
    statusText: recheckState.statusText
  });

  const issueCount = recheckState.mismatches.length + recheckState.absentInSheet.length;
  const overlayDismissMs = issueCount ? 120000 : 20000;
  window.setTimeout(() => {
    if (!recheckState.running && !autoRunState.running) {
      removeAutoRunOverlay();
    }
  }, overlayDismissMs);

  return {
    ok: true,
    checkedCount: recheckState.checkedCount,
    matchCount: recheckState.matchCount,
    mismatches: recheckState.mismatches,
    absentInSheet: recheckState.absentInSheet
  };
}

async function goToNextStudent(delayAfterNextMs, setStatus = setAutoRunStatus) {
  if (!isNextStudentAvailable()) {
    return false;
  }

  const beforeKey = getStudentNavigationKey(getBlackboardStudentDetails());
  setStatus("Next student...");
  findNextStudentButton().click();

  const navigated = await waitForStudentNavigationChange(beforeKey);
  if (!navigated) {
    return false;
  }

  await bbDelay(delayAfterNextMs);
  return true;
}

function stopAutoGrading(reason) {
  autoRunState.stopRequested = true;
  const prefix = reason || "Stopping...";
  if (autoRunState.absentStudents.length) {
    setAutoRunStatus(`${prefix}\n\n${formatAbsentStudentsBlock(autoRunState.absentStudents)}`);
  } else {
    setAutoRunStatus(prefix);
  }
}

async function waitForStudentNavigationChange(previousKey, timeoutMs = 25000) {
  const effectiveTimeout = document.hidden ? Math.max(timeoutMs, 60000) : timeoutMs;
  const started = Date.now();
  while (Date.now() - started < effectiveTimeout) {
    if (isRunStopRequested()) {
      return false;
    }

    const details = getBlackboardStudentDetails();
    const nextKey = getStudentNavigationKey(details);
    if (nextKey !== previousKey && details.uowId) {
      await waitForBlackboardControls({ needsMark: true, needsFeedback: true });
      await bbDelay(600);
      return true;
    }

    await bbDelay(350);
  }
  return false;
}

async function tryGradeCurrentStudentFromSheet(webhookUrl, autoSubmit) {
  const details = getBlackboardStudentDetails();
  if (!details.uowId) {
    throw new Error("Could not read UoW ID on this page.");
  }

  const label = details.studentName || `UoW ${details.uowId}`;
  setAutoRunStatus(`Looking up sheet for ${label} (${details.uowId})...`);

  let sheetData;
  try {
    sheetData = await lookupMarksFromSheetWebhook(webhookUrl, details.uowId);
  } catch (error) {
    if (isSheetRowMissingError(error)) {
      recordAbsentStudent(details);
      setAutoRunStatus(`Skipped absent (no sheet row): ${label} (${details.uowId})`);
      return { skipped: true, details };
    }
    throw error;
  }

  const mark = String(sheetData.mark ?? "").trim();
  const feedback = String(sheetData.feedback ?? "").trim();

  if (!mark && !feedback) {
    recordAbsentStudent(details);
    setAutoRunStatus(`Skipped absent (empty sheet row): ${label} (${details.uowId})`);
    return { skipped: true, details };
  }

  setAutoRunStatus(`Applying mark ${mark || "—"} for ${label}...`);
  const result = await applyBlackboardGrade({ mark, feedback, autoSubmit });
  if (!result.ok) {
    throw new Error(result.error || "Apply failed.");
  }

  autoRunState.processedCount += 1;
  setAutoRunStatus(`Saved ${label} (${details.uowId}). Mark: ${mark || "—"}`);
  await bbDelay(1200);
  return { skipped: false, details };
}

async function runAutoGradingLoop(options) {
  if (autoRunState.running) {
    return { ok: false, error: "Auto grading is already running." };
  }
  if (recheckState.running) {
    return { ok: false, error: "Stop the accuracy recheck before starting auto grading." };
  }

  const webhookUrl = String(options?.webhookUrl || "").trim();
  if (!webhookUrl) {
    return { ok: false, error: "Add your Apps Script webhook URL in the extension popup first." };
  }

  const autoSubmit = options?.autoSubmit !== false;
  const delayAfterApplyMs = Number(options?.delayAfterApplyMs) || 1500;
  const delayAfterNextMs = Number(options?.delayAfterNextMs) || 800;

  autoRunState.running = true;
  autoRunState.stopRequested = false;
  autoRunState.processedCount = 0;
  autoRunState.absentStudents = [];
  ensureAutoRunOverlay();
  setOverlayRecheckButtonVisible(false);
  setAutoRunStatus("Auto grading started on this student...");

  try {
    while (!autoRunState.stopRequested) {
      const outcome = await tryGradeCurrentStudentFromSheet(webhookUrl, autoSubmit);
      if (!outcome.skipped) {
        await bbDelay(delayAfterApplyMs);
      } else {
        await bbDelay(200);
      }

      if (autoRunState.stopRequested) {
        break;
      }

      setAutoRunStatus("Checking for next student...");
      const hasNext = await waitForNextStudentAvailable(document.hidden ? 30000 : 20000);
      if (!hasNext) {
        const reason = findNextStudentButton()
          ? "Next Student stayed disabled — likely last student in this BB list."
          : "Next Student control not found — end of list or grading panel still loading.";
        setAutoRunStatus(buildAutoRunFinishedMessage(reason));
        break;
      }

      const moved = await goToNextStudent(delayAfterNextMs);
      if (!moved) {
        const hint = document.hidden
          ? "Tab was in background (Chrome slows timers). Keep this tab focused for long runs."
          : "Blackboard did not load the next attempt in time.";
        setAutoRunStatus(
          `Stopped: ${hint}\n\n${buildAutoRunFinishedMessage("Next student did not load in time.")}`
        );
        break;
      }
    }
  } catch (error) {
    setAutoRunStatus(`Stopped: ${error.message}\n\n${buildAutoRunFinishedMessage()}`);
  }

  if (!autoRunState.statusText.startsWith("Stopped:") && !autoRunState.statusText.includes("Reason:")) {
    setAutoRunStatus(buildAutoRunFinishedMessage("Auto-grade loop ended."));
  }

  autoRunState.running = false;
  sendAutoRunProgress({
    running: false,
    stopRequested: autoRunState.stopRequested,
    processedCount: autoRunState.processedCount,
    absentStudents: autoRunState.absentStudents,
    statusText: autoRunState.statusText
  });

  setOverlayRecheckButtonVisible(true);

  return {
    ok: true,
    processedCount: autoRunState.processedCount,
    absentStudents: autoRunState.absentStudents
  };
}

async function applyBlackboardGrade({ mark, feedback, autoSubmit }) {
  const hasMark = mark !== "" && mark != null;
  const hasFeedback = Boolean(String(feedback || "").trim());

  const controls = await waitForBlackboardControls({
    needsMark: hasMark,
    needsFeedback: hasFeedback
  });
  if (!controls) {
    return { ok: false, error: "Blackboard grading controls not found on this page." };
  }

  if (hasMark) {
    try {
      await commitBlackboardMark(controls.markInput, mark);
    } catch (_) {
      return { ok: false, error: "Could not set mark on Blackboard page." };
    }
    await bbDelay(400);
  }

  if (hasFeedback) {
    const opened = await ensureBlackboardFeedbackEditable();
    if (!opened) {
      return {
        ok: false,
        error: "Feedback is read-only. Could not click Edit overall feedback (pencil icon)."
      };
    }

    const editor = await waitForEditableFeedbackEditor();
    if (!editor) {
      return { ok: false, error: "Feedback editor did not open for editing." };
    }

    const applied = setBlackboardFeedback(feedback);
    if (!applied) {
      return { ok: false, error: "Could not set feedback on Blackboard page." };
    }
    await bbDelay(300);

    if (autoSubmit) {
      const saveButton = findBlackboardSaveButton();
      if (!saveButton) {
        return { ok: false, error: "Save button not found after opening feedback editor." };
      }
      clickBlackboardSaveButton(saveButton);
      await bbDelay(200);
    }
  }

  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "BBG_PING") {
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === "BBG_GET_CONTEXT") {
    const details = getBlackboardStudentDetails();
    sendResponse({
      ok: true,
      userId: details.userId,
      uowId: details.uowId,
      studentName: details.studentName,
      attemptId: details.attemptId
    });
    return false;
  }

  if (message?.type === "BBG_APPLY_GRADE") {
    applyBlackboardGrade({
      mark: message.mark || "",
      feedback: message.feedback || "",
      autoSubmit: Boolean(message.autoSubmit)
    }).then((result) => {
      sendResponse(result);
    }).catch((error) => {
      sendResponse({ ok: false, error: error?.message || "Could not apply values on Blackboard page." });
    });
    return true;
  }

  if (message?.type === "BBG_START_AUTO_RUN") {
    if (isAnyRunActive()) {
      sendResponse({ ok: false, error: "Another run is already active on this tab." });
      return false;
    }
    runAutoGradingLoop(message).catch(() => {
      /* errors shown in overlay */
    });
    sendResponse({ ok: true, started: true });
    return false;
  }

  if (message?.type === "BBG_STOP_AUTO_RUN") {
    stopAutoGrading("Stopped from extension.");
    setOverlayRecheckButtonVisible(true);
    sendResponse({ ok: true, running: false });
    return false;
  }

  if (message?.type === "BBG_GET_AUTO_STATUS") {
    sendResponse({
      ok: true,
      running: autoRunState.running,
      stopRequested: autoRunState.stopRequested,
      processedCount: autoRunState.processedCount,
      absentStudents: autoRunState.absentStudents,
      statusText: autoRunState.statusText
    });
    return false;
  }

  if (message?.type === "BBG_START_RECHECK") {
    if (isAnyRunActive()) {
      sendResponse({ ok: false, error: "Another run is already active on this tab." });
      return false;
    }
    runRecheckLoop(message).catch(() => {
      /* errors shown in overlay */
    });
    sendResponse({ ok: true, started: true });
    return false;
  }

  if (message?.type === "BBG_STOP_RECHECK") {
    stopRecheck("Stopped from extension.");
    sendResponse({ ok: true, running: false });
    return false;
  }

  if (message?.type === "BBG_GET_RECHECK_STATUS") {
    sendResponse({
      ok: true,
      running: recheckState.running,
      stopRequested: recheckState.stopRequested,
      checkedCount: recheckState.checkedCount,
      matchCount: recheckState.matchCount,
      mismatches: recheckState.mismatches,
      absentInSheet: recheckState.absentInSheet,
      statusText: recheckState.statusText
    });
    return false;
  }

  return false;
});

} /* end initBlackboardQuickGrader */
