/**
 * Blackboard mark lookup — READ ONLY (does not write to the sheet).
 *
 * Deploy: Web app → Execute as Me → Who has access: Anyone
 * Paste the /exec URL into the Blackboard extension popup.
 *
 * Sheet layout (row 1 = headers):
 *   A: UoW ID   B: Marks   C: Feedbacks
 *
 * Optional: set SHEET_NAME to your tab name, or leave blank to use the first tab.
 */
const SHEET_NAME = "cw1";

function doPost(e) {
  try {
    const body = parseRequestBody(e);
    if (body.action !== "lookup") {
      return jsonResponse({
        ok: false,
        error: 'Send JSON: { "action": "lookup", "uowId": "1953256" }'
      });
    }
    return jsonResponse(lookupByUowId(body.uowId));
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err.message || err) });
  }
}

/** Quick test in browser: YOUR_EXEC_URL?uowId=1953256 */
function doGet(e) {
  try {
    const uowId = e?.parameter?.uowId;
    if (!uowId) {
      return jsonResponse({
        ok: false,
        error: "Lookup only. Use POST { action: lookup, uowId } or GET ?uowId=1953256"
      });
    }
    return jsonResponse(lookupByUowId(uowId));
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err.message || err) });
  }
}

function parseRequestBody(e) {
  if (!e?.postData?.contents) {
    return {};
  }
  return JSON.parse(e.postData.contents);
}

function normalizeId(value) {
  return String(value == null ? "" : value).replace(/\D/g, "");
}

function getMarksSheet() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (SHEET_NAME) {
    const named = spreadsheet.getSheetByName(SHEET_NAME);
    if (named) {
      return named;
    }
  }
  return spreadsheet.getSheets()[0];
}

function lookupByUowId(rawId) {
  const uowId = normalizeId(rawId);
  if (!uowId) {
    return { ok: false, error: "Missing uowId" };
  }

  const sheet = getMarksSheet();
  if (!sheet) {
    return { ok: false, error: "No sheet found in this spreadsheet." };
  }

  const values = sheet.getDataRange().getValues();
  let checkedRows = 0;

  for (let i = 0; i < values.length; i += 1) {
    const rowId = normalizeId(values[i][0]);
    if (!rowId) {
      continue;
    }

    checkedRows += 1;
    if (rowId === uowId) {
      return {
        ok: true,
        uowId,
        mark: values[i][1] == null ? "" : values[i][1],
        feedback: values[i][2] == null ? "" : String(values[i][2])
      };
    }
  }

  return {
    ok: false,
    error: "No row for UoW ID " + uowId + " on tab \"" + sheet.getName() + "\" (" + checkedRows + " data rows checked)."
  };
}

function jsonResponse(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}
