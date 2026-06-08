# Moodle Quick Grader (Chrome Extension)

This extension works on the currently open Moodle grader page, fills grade and feedback, and optionally clicks **Save changes**.

## Features

- Popup auto-detects current student IDs from grader page:
  - RGU ID
  - Moodle User ID
- Grade dropdown: `A`, `B`, `C`, `D`, `E`, `F`, `N/S`.
- Feedback text field with voice-to-text.
- Voice-to-text feedback using browser speech recognition.
- Autofills:
  - Grade (`#id_grade`)
  - Feedback editor (`#id_assignfeedbackcomments_editor`)
- Optional auto-submit (`Save changes`) on the same page.

## Install

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked**
4. Select this folder:
   - `/Users/indrajith/Desktop/automation`

## Use

1. Open the target Moodle grader page in a logged-in browser tab.
2. Click extension icon.
3. Select grade and provide feedback.
4. Record voice feedback with **Start voice** (or type manually).
5. Click **Apply on Current Page**.

The extension updates the currently open grader page directly.

## Notes

- Works only on `campusmoodle.rgu.ac.uk`.
- Speech recognition availability depends on Chrome support and mic permissions.

## Optional Google Sheet logging

You cannot append rows to a Google Sheets edit URL directly from the extension.
Use a Google Apps Script web app (doPost endpoint), then paste that URL in popup under **Google Sheet Logging**.

Suggested payload keys sent by extension:
- `timestamp`
- `studentRguId`
- `studentUserId`
- `finalGrade`
- `workflowState`
- `rubric1` ... `rubric7`
- `feedback`
