const PENDING_KEY = "moodleQuickGraderPending";
const MAX_PENDING_AGE_MS = 10 * 60 * 1000;
let tabRecognition = null;
let tabListening = false;
let tabFinalTranscript = "";
let tabLastFinalChunk = "";
let shouldKeepTabListening = false;
let tabRestartTimer = null;

function delay(ms) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function getPageContext() {
  const url = new URL(window.location.href);
  return {
    assignmentId: url.searchParams.get("id") || "",
    action: url.searchParams.get("action") || "",
    studentId: url.searchParams.get("userid") || ""
  };
}

function getCurrentStudentDetails() {
  const userInfo = document.querySelector('[data-region="user-info"]');
  const userId = userInfo?.getAttribute("data-userid") || getPageContext().studentId || "";
  const summary = userInfo?.querySelector("small")?.textContent?.trim() || "";
  const firstToken = summary.split(",")[0]?.trim() || "";
  const rguId = /^\d+$/.test(firstToken) ? firstToken : "";

  return { userId, rguId };
}

function setInputValue(el, value) {
  if (!el) {
    return;
  }
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function normalizeGradeText(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
}

function setGradeValue(gradeEl, gradeLabel) {
  if (!gradeEl || !gradeLabel) {
    return false;
  }

  const wanted = normalizeGradeText(gradeLabel);
  if (!wanted) {
    return false;
  }

  if (gradeEl.tagName === "SELECT") {
    const options = Array.from(gradeEl.options || []);
    const exact = options.find((opt) => {
      const byValue = normalizeGradeText(opt.value) === wanted;
      const byText = normalizeGradeText(opt.textContent) === wanted;
      return byValue || byText;
    });

    const prefixMatch = exact || options.find((opt) => {
      const byText = normalizeGradeText(opt.textContent).startsWith(`${wanted}-`);
      const byValue = normalizeGradeText(opt.value).startsWith(`${wanted}-`);
      return byText || byValue;
    });

    if (!prefixMatch) {
      return false;
    }

    gradeEl.value = prefixMatch.value;
    gradeEl.dispatchEvent(new Event("input", { bubbles: true }));
    gradeEl.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  setInputValue(gradeEl, gradeLabel);
  return true;
}

function setWorkflowToMarkingCompleted() {
  const workflowSelect = document.querySelector("#id_workflowstate");
  if (!workflowSelect || workflowSelect.tagName !== "SELECT") {
    return { ok: true, value: null };
  }

  const options = Array.from(workflowSelect.options || []);
  const targetByValue = options.find((opt) => normalizeGradeText(opt.value) === "READYFORREVIEW");
  const targetByText = options.find((opt) => {
    const text = normalizeGradeText(opt.textContent);
    return text === "MARKINGCOMPLETED" || text.includes("MARKINGCOMPLETED");
  });
  const target = targetByValue || targetByText;

  if (!target) {
    return { ok: false, value: workflowSelect.value };
  }

  workflowSelect.selectedIndex = target.index;
  workflowSelect.value = target.value;
  workflowSelect.dispatchEvent(new Event("input", { bubbles: true }));
  workflowSelect.dispatchEvent(new Event("change", { bubbles: true }));
  workflowSelect.dispatchEvent(new Event("blur", { bubbles: true }));

  if (window.jQuery) {
    window.jQuery(workflowSelect).trigger("change");
  }

  return { ok: normalizeGradeText(workflowSelect.value) === normalizeGradeText(target.value), value: workflowSelect.value };
}

function setAttoFeedback(feedback) {
  const editable = document.querySelector("#id_assignfeedbackcomments_editoreditable");
  if (editable) {
    editable.innerHTML = "";
    const p = document.createElement("p");
    p.textContent = feedback;
    editable.appendChild(p);
    editable.dispatchEvent(new Event("input", { bubbles: true }));
  }

  const textarea = document.querySelector("#id_assignfeedbackcomments_editor");
  if (textarea) {
    setInputValue(textarea, feedback);
  }
}

function sendSpeechUpdate(payload) {
  chrome.runtime.sendMessage({
    type: "MQG_TAB_SPEECH_UPDATE",
    ...payload
  }).catch(() => {
    /* popup may be closed; ignore */
  });
}

function clearTabRestartTimer() {
  if (tabRestartTimer) {
    window.clearTimeout(tabRestartTimer);
    tabRestartTimer = null;
  }
}

function normalizeTranscript(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function createTabSpeechRecognition() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    return null;
  }

  const instance = new SpeechRecognition();
  instance.lang = "en-GB";
  instance.interimResults = true;
  instance.continuous = true;

  instance.onstart = () => {
    tabListening = true;
    sendSpeechUpdate({ status: "listening" });
  };

  instance.onresult = (event) => {
    let interim = "";
    const newFinalChunks = [];
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const text = normalizeTranscript(event.results[i][0].transcript);
      if (!text) {
        continue;
      }

      if (event.results[i].isFinal) {
        tabFinalTranscript += `${text} `;
        if (text !== tabLastFinalChunk) {
          tabLastFinalChunk = text;
          newFinalChunks.push(text);
        }
      } else {
        interim += text;
      }
    }
    sendSpeechUpdate({
      status: "listening",
      appendText: newFinalChunks.join(" ").trim(),
      interimText: normalizeTranscript(interim)
    });
  };

  instance.onerror = (event) => {
    const err = event.error || "unknown";
    if (err === "aborted") {
      return;
    }

    if ((err === "network" || err === "no-speech") && shouldKeepTabListening) {
      sendSpeechUpdate({ status: "recovering", error: err });
      return;
    }

    shouldKeepTabListening = false;
    clearTabRestartTimer();
    sendSpeechUpdate({ status: "error", error: err });
  };

  instance.onend = () => {
    tabListening = false;
    if (!shouldKeepTabListening) {
      clearTabRestartTimer();
      sendSpeechUpdate({ status: "idle" });
      return;
    }

    clearTabRestartTimer();
    tabRestartTimer = window.setTimeout(() => {
      try {
        tabRecognition?.start();
      } catch (_) {
        /* retry on next cycle if browser still busy */
      }
    }, 350);
    sendSpeechUpdate({ status: "recovering" });
  };

  return instance;
}


async function waitForFormElements(timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const gradeInput = document.querySelector("#id_grade");
    const feedbackTextarea = document.querySelector("#id_assignfeedbackcomments_editor");
    const saveButton = document.querySelector("button[name='savechanges']");

    if (gradeInput && feedbackTextarea && saveButton) {
      return { gradeInput, feedbackTextarea, saveButton };
    }

    await delay(300);
  }

  return null;
}

function shouldApplyPending(pending, page) {
  if (!pending || !page.assignmentId || !page.studentId) {
    return false;
  }

  const stillFresh = Date.now() - (pending.createdAt || 0) < MAX_PENDING_AGE_MS;
  return (
    stillFresh &&
    pending.assignmentId === page.assignmentId &&
    pending.studentId === page.studentId &&
    page.action === "grader"
  );
}

async function runAutofill() {
  const data = await chrome.storage.local.get(PENDING_KEY);
  const pending = data?.[PENDING_KEY];
  if (!pending) {
    return;
  }

  const page = getPageContext();
  if (!shouldApplyPending(pending, page)) {
    return;
  }

  const controls = await waitForFormElements();
  if (!controls) {
    console.warn("Moodle Quick Grader: form controls not found.");
    return;
  }

  if (pending.grade) {
    setInputValue(controls.gradeInput, pending.grade);
  }

  if (pending.feedback) {
    setAttoFeedback(pending.feedback);
  }

  await chrome.storage.local.remove(PENDING_KEY);

  if (pending.autoSubmit) {
    controls.saveButton.click();
  }
}

runAutofill().catch((error) => {
  console.error("Moodle Quick Grader failed:", error);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "MQG_PING") {
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === "MQG_GET_CONTEXT") {
    const page = getPageContext();
    if (page.action !== "grader") {
      sendResponse({ ok: false, error: "Open a Moodle grader page first." });
      return false;
    }

    const details = getCurrentStudentDetails();
    sendResponse({ ok: true, userId: details.userId, rguId: details.rguId });
    return false;
  }

  if (message?.type === "MQG_APPLY_GRADE") {
    const page = getPageContext();
    if (page.action !== "grader") {
      sendResponse({ ok: false, error: "Open a Moodle grader page first." });
      return false;
    }

    waitForFormElements().then((controls) => {
      if (!controls) {
        sendResponse({ ok: false, error: "Grading controls not found on this page." });
        return;
      }

      if (message.grade) {
        const applied = setGradeValue(controls.gradeInput, message.grade);
        if (!applied) {
          sendResponse({ ok: false, error: `Grade option '${message.grade}' was not found on this page.` });
          return;
        }
      }

      if (message.feedback) {
        setAttoFeedback(message.feedback);
      }

      const workflowResult = setWorkflowToMarkingCompleted();
      if (!workflowResult.ok) {
        sendResponse({ ok: false, error: "Could not find 'Marking completed' in workflow state dropdown." });
        return;
      }

      if (message.autoSubmit) {
        controls.saveButton.click();
      }

      sendResponse({ ok: true, workflowValue: workflowResult.value });
    }).catch((error) => {
      sendResponse({ ok: false, error: error?.message || "Could not apply grade on page." });
    });

    return true;
  }

  if (message?.type !== "MQG_TOGGLE_TAB_SPEECH") {
    return false;
  }

  const page = getPageContext();
  if (page.action !== "grader") {
    sendResponse({ ok: false, error: "Open a Moodle grader page first." });
    return false;
  }

  if (!tabRecognition) {
    tabRecognition = createTabSpeechRecognition();
  }

  if (!tabRecognition) {
    sendResponse({ ok: false, error: "Speech recognition is not supported on this page." });
    return false;
  }

  try {
    if (tabListening) {
      shouldKeepTabListening = false;
      clearTabRestartTimer();
      tabRecognition.stop();
      sendResponse({ ok: true, listening: false });
    } else {
      if (message?.resetTranscript) {
        tabFinalTranscript = "";
        tabLastFinalChunk = "";
      }
      shouldKeepTabListening = true;
      clearTabRestartTimer();
      tabRecognition.start();
      sendResponse({ ok: true, listening: true });
    }
  } catch (error) {
    sendResponse({ ok: false, error: error?.message || "Could not toggle speech recognition." });
  }

  return false;
});
