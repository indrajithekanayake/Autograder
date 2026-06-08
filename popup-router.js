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

async function loadPopupForActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  const target = isBlackboardGraderUrl(tab?.url)
    ? "popup-blackboard.html"
    : "popup.html";

  if (window.location.pathname.endsWith(target)) {
    return;
  }

  window.location.replace(chrome.runtime.getURL(target));
}

loadPopupForActiveTab();
