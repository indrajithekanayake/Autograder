function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function parseSheetResponseText(text) {
  if (!text) {
    throw new Error("Sheet returned an empty response.");
  }
  try {
    return JSON.parse(text);
  } catch (_) {
    throw new Error("Sheet did not return JSON. Use the deployed /exec web app URL.");
  }
}

async function lookupSheet(webhookUrl, uowId) {
  const url = String(webhookUrl || "").trim();
  const normalizedId = String(uowId || "").replace(/\D/g, "");

  if (!url) {
    throw new Error("Missing Apps Script webhook URL.");
  }
  if (!url.includes("script.google.com")) {
    throw new Error("URL must be a Google Apps Script web app (script.google.com/.../exec).");
  }
  if (!normalizedId) {
    throw new Error("Missing UoW ID for sheet lookup.");
  }

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "lookup",
      uowId: normalizedId
    }),
    redirect: "follow"
  });

  if (!res.ok) {
    throw new Error(`Sheet lookup failed (HTTP ${res.status}).`);
  }

  const json = await parseSheetResponseText(await res.text());
  if (!json || json.ok === false) {
    const message = json?.error || `No sheet row for UoW ID ${normalizedId}.`;
    const err = new Error(message);
    err.notFound = true;
    throw err;
  }

  return {
    mark: json.mark ?? json.marks ?? "",
    feedback: json.feedback ?? json.feedbacks ?? ""
  };
}

function isRowNotFoundError(error) {
  if (error?.notFound) {
    return true;
  }
  const message = String(error?.message || error || "").toLowerCase();
  return message.includes("no row") || message.includes("no sheet row");
}

async function pingBbFrame(tabId, frameId) {
  try {
    const response = await chrome.tabs.sendMessage(
      tabId,
      { type: "BBG_PING" },
      { frameId }
    );
    return Boolean(response?.ok);
  } catch (_) {
    return false;
  }
}

async function findBbListenerFrame(tabId) {
  let frames = [{ frameId: 0 }];
  try {
    frames = await chrome.webNavigation.getAllFrames({ tabId });
  } catch (_) {
    /* fall back to main frame only */
  }

  for (const frame of frames) {
    if (await pingBbFrame(tabId, frame.frameId)) {
      return frame.frameId;
    }
  }
  return null;
}

async function injectBbContentScript(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: ["content-blackboard.js"]
  });
}

async function ensureBbTabBridge(tabId) {
  if (!tabId) {
    throw new Error("No active tab.");
  }

  let frameId = await findBbListenerFrame(tabId);
  if (frameId !== null) {
    return frameId;
  }

  try {
    await injectBbContentScript(tabId);
  } catch (error) {
    const message = String(error?.message || error || "");
    if (!message.includes("Cannot access contents of")) {
      frameId = await findBbListenerFrame(tabId);
      if (frameId !== null) {
        return frameId;
      }
    }
    throw new Error(
      message || "Could not inject into this tab. Open the Blackboard grading panel and reload the page."
    );
  }

  for (let attempt = 0; attempt < 16; attempt += 1) {
    await delay(250);
    frameId = await findBbListenerFrame(tabId);
    if (frameId !== null) {
      return frameId;
    }
  }

  throw new Error(
    "Blackboard grading frame not found. Open a student attempt (flexible-attempt-grading), reload the tab, then try again."
  );
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "BBG_SHEET_LOOKUP") {
    lookupSheet(message.webhookUrl, message.uowId)
      .then((data) => {
        sendResponse({
          ok: true,
          mark: data.mark,
          feedback: data.feedback
        });
      })
      .catch((error) => {
        sendResponse({
          ok: false,
          notFound: isRowNotFoundError(error),
          error: error?.message || String(error)
        });
      });
    return true;
  }

  if (message?.type === "BBG_ENSURE_BRIDGE") {
    ensureBbTabBridge(message.tabId)
      .then((frameId) => {
        sendResponse({ ok: true, frameId });
      })
      .catch((error) => {
        sendResponse({
          ok: false,
          error: error?.message || String(error)
        });
      });
    return true;
  }

  return false;
});
