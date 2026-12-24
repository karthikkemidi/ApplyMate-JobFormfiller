# Application Autofiller

Application Autofiller is a local-first Chrome extension for maintaining a private job-search profile, reviewing career-site form fields, managing approved answer memories, storing resume versions, and tracking applications. You review every field and submit applications yourself.

## Delivery status

| Area | Scope | Status |
| --- | --- | --- |
| Private profile | Profile editor, encrypted local vault, encrypted backup/restore | Implemented |
| Career-site assistance | Page-agnostic field discovery, preview, user-triggered fill | Implemented for accessible native controls; test on each site |
| Answer library | Exact approved answers, aliases, scope-aware matching, review and correction flow | Implemented |
| Application toolkit | Encrypted resume versions, manual upload guidance, application tracker | Implemented |
| Reliability | Automated synthetic form coverage and local release checks | Automated checks implemented; real-employer-site validation remains open |

## Requirements and local setup

Requirements: Node.js 22 or newer, npm, and Chrome 116 or newer.

```sh
npm install
npm test
npm run build
```

To load or update the extension in Chrome:

1. Open `chrome://extensions` and enable **Developer mode**.
2. Choose **Load unpacked** and select this project's generated `dist/` folder.
3. Click Application Autofiller in the extension toolbar to open its persistent side panel. Use **Details → Extension options** to edit your profile.
4. Create the encrypted vault with a passphrase of at least 6 characters. For an existing vault, unlock it once after updating and leave **Remember this Chrome profile** checked. Application Autofiller stores a non-extractable unlock key in this profile, so it will not ask each time. The passphrase is still needed to restore an encrypted backup.

After changing code, run the build again and click **Reload** on the extension card. The automated tests use synthetic profile and Workday-form data; do not add real resumes, profile data, or backup files to the repository.

## Profile and backup

Edit the personal profile, education, experience, skills, and professional links in the extension options page. Changes are persisted only when **Save profile** is chosen.

The profile and additional records are encrypted locally using AES-GCM with a key derived through PBKDF2/SHA-256. To avoid repeated prompts, the non-extractable key is remembered in extension IndexedDB on this Chrome profile. A remembered vault stays unlocked while Application Autofiller is open. Anyone who can use this OS account and Chrome profile can use the vault; this convenience does not protect against malware or another person using the same account. **Lock & forget this device** removes the remembered key and requires the passphrase next time. Simultaneous edits are guarded: a stale save is rejected rather than overwriting newer vault contents. Exported backups remain encrypted and require the passphrase to restore. Restore validates and previews the backup and only replaces the current vault after explicit confirmation. Older profile-only backups are accepted and upgraded on their next save.

## Career-site form assistance

1. Open a regular HTTP or HTTPS careers page on any employer site, including Amazon, Google, Microsoft, Workday, and other ATS providers.
2. Click Application Autofiller in the toolbar. The side panel stays open while you navigate between pages in the same browser window and refreshes its active-page status.
3. Choose **Scan this page**. With this Chrome profile remembered, scanning does not require entering the passphrase. Scanning only inspects visible supported native controls; it does not fill or submit the form.
4. Review the field labels, options, suggested values, and reasons. Exact profile matches and previously approved answer matches may be suggested. Unknown, incompatible, stale, conflicting, sensitive, and pre-filled fields are not automatically selected.
5. Select **Fill selected fields** only after reviewing the suggestions. For an unknown answer, type or choose a value in its review card. Choose **Use once** to avoid saving it, or **Save reusable & fill** to approve it for all supported employers. Sensitive questions can only be used once.
6. Verify every field on the employer page. Select and upload a resume manually if needed, then submit the application yourself only if intended.

The extension has no automatically granted host access. It requests optional access only to the current site's host after you choose **Scan**; Chrome remembers a granted site permission until you remove it in the extension's site-access settings. Application Autofiller scans only after your explicit action and does not send page data to a server. Regular HTTP and HTTPS sites are eligible, regardless of employer or ATS. Chrome blocks extensions on protected browser pages such as `chrome://` and the Chrome Web Store, and some PDF, cross-origin frame, or site-restricted pages may not be readable; the side panel reports access failures.

Native text, date, number, URL, `<select>`, radio, and checkbox controls are supported. Yes/No checkbox pairs are grouped as one choice, and Application Autofiller activates the selected control's associated label when available so the page can process its normal change events. Dropdown values are set only when they exactly match the available options; native controls that reject the change or custom dropdowns may need manual entry. Custom ARIA checkboxes, radio controls, and switches are reported as unsupported and need manual interaction. Agreement/consent and other sensitive fields are never automatically approved; answer them directly on the employer site. Buttons are never clicked automatically, so **Next**, **Continue**, and **Submit** remain under your control. Hidden controls and fields without usable labels require manual entry.

Successful saves, validation errors, and scan results appear as compact notifications at the bottom of the window.

## Approved answer memory

- Answers are created by you in the **Answer library** or during a career-page review. No fuzzy score or generated guess can approve a value.
- Exact question wording is matched after case and punctuation normalization. Aliases are reused only when you explicitly add equivalent wording.
- In career-page review, choose **Use once** to fill without saving or **Save reusable & fill** to store the approved answer for all supported employers. The answer library still lets you maintain employer-specific and application-specific records.
- Employer scope matches the exact current hostname. Application-specific answers do not carry to another job page. More-specific answers take precedence over less-specific answers.
- Stale, conflicting, and incompatible answers require review. Sensitive or job-specific information (for example work authorization, salary, demographics, and identity details) is never autofilled and is never remembered from the popup review flow.
- Review stored answers in the library: edit wording, aliases, value or scope; mark an answer stale; explicitly verify it again; or delete it.

## Resumes and application tracker

- Save up to five PDF/DOCX files, each up to 5 MB. Resume contents and their metadata are encrypted in the vault and in encrypted backups.
- After unlocking the side panel, choose a saved resume version and select **Download for upload**; this does not require scanning a page. Drag the downloaded file from Downloads to the employer's upload area or choose it in the employer's file picker. Browser security prevents extensions from assigning a local file to a site's upload field.
- Add and update application records manually. Application Autofiller does not scrape application status or claim that a submission occurred.
- The **Submitted** status is saved only after you check the explicit confirmation box. Saved job URLs must use HTTP(S); query parameters and fragments are removed, and URLs containing login credentials are rejected.
- Deleting a resume prompts before removing it and clears its references from tracked applications.

## Reliability and release validation

`npm test` includes schema, encryption/backup migration, remembered-key persistence, conservative matcher, and synthetic DOM fixture tests for field discovery, changed/hidden controls, exact option selection, Yes/No checkbox grouping, associated-label clicks, required-radio form validation, and preserving values. `npm run build` runs the TypeScript check and creates the unpacked extension in `dist/`. Run `npm audit` to check installed dependencies.

Synthetic tests cannot establish compatibility with every employer or ATS. Validate supported controls on the specific career sites you use, and only interact with sites where you are authorized to do so. Never submit test applications or use false personal information. Each employer and ATS may use different custom markup, which can require manual completion.

## Privacy and limitations

Application Autofiller has no backend, cloud sync, analytics, remote scripts, or network integration. Back up the encrypted vault and store its passphrase separately. A backup is sensitive even though it is encrypted. Do not commit backups, real resumes, or personal profile data.

Optional cloud backup and local resume parsing are deferred; neither is needed for this local MVP. Application Autofiller does not store passwords, automatically choose uploaded files, make employment-eligibility or demographic decisions, or submit applications. It does not provide AI-generated answers or guarantee compatibility with every ATS or employer website.
