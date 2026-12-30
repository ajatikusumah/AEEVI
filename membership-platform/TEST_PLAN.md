# AEEVI membership staging checks

Run these checks only in a dedicated non-production Supabase project after applying the migration, deploying the Edge Function, and configuring Auth and Storage. These are acceptance checks; they have not run against a live Supabase project.

## Member account and application

1. Without Supabase configuration, the public form displays the setup notice and sends no data.
2. With configuration, request a magic link. An unconfirmed or signed-out caller cannot submit, revise, or view an application.
3. Confirmed applicants see only their own application history, NRA and annual-dues status.
4. With no open registration window, a valid account receives a closed-window response. Test exact Jakarta boundaries: 1 and 30 January, then 1 and 30 June.
5. Within an open window, submit a new application and a renewal with an NRA. The API stores the authenticated account email, not an unverified email supplied by the form.
6. A second active application by the same account in the same window is rejected.
7. Confirm a payment amount other than Rp 200.000 is rejected by the API and database. Upload a PDF/JPG/PNG below 5 MB. Confirm another account cannot read or replace the object. Confirm files above 5 MB and unsupported content types are rejected.
8. An existing-member renewal preserves its NRA. If the verified account/email does not match the master record, flag it for manual NRA and identity review before approval; a conflicting link to another account must fail.
9. For an application returned for correction, update the requested fields and resubmit; confirm the review history and status remain associated with the same application.
10. For rejected payment evidence, upload a replacement and confirm the previous payment decision remains auditable.

## Pengurus roles

- Registrar: can inspect application details and request correction or reject; cannot inspect payment evidence, verify payment, approve membership, or export the master.
- Treasurer: can inspect payment evidence and verify/reject payment; cannot approve membership or export the master.
- Membership admin: can perform validation and approve after payment is verified; can export the member workbook.
- Superadmin: can perform all membership actions and access operator administration. Provision or change operator roles only through the trusted project-owner procedure.
- A disabled or unlisted account receives a 403 response from admin actions.
- A member cannot call admin actions by changing browser controls or request payload.
- Confirm unauthorized roles cannot retrieve signed evidence URLs, and that each allowed evidence URL expires.

## NRA, dues and outputs

1. Approval without verified payment fails and leaves the application unapproved.
2. Submit a new application whose email or exact name matches the master. Confirm the queue flags it for duplicate review and approval is blocked until the reviewer acknowledges the check.
3. Approve a paid new member. Verify one NRA is issued in `BYYYYNNNN` format using the application's registration year, the application links to the member, and the NRA cannot later be changed.
4. Approve a paid renewal. Verify the existing NRA remains unchanged and only one annual-dues record exists for that member and year. An unlinked renewal must show a manual identity-review flag.
5. Attempt concurrent approvals for new members. Confirm NRA values remain unique and retired NRA values are not reused.
6. Confirm payment and application decisions appear in the audit log.
7. Download the Excel workbook from the pengurus page. Confirm the member and annual-dues sheets contain no payment evidence files or storage paths.
8. Confirm an approved member can display and print/save the digital card.
9. Confirm WhatsApp invitations are not sent automatically; any later automation must use an approved AEEVI channel and invitation URL.

## Data and recovery

- Import only the reviewed primary-name master. Keep the 54 remaining source records marked for review in a manual queue; do not import removed comparison names as member aliases.
- Verify the database backup and payment-evidence file backup separately. Test restoration procedures before launch.
- Confirm export and backup files are stored with access limited to authorized AEEVI administrators.

## Dashboard and role UI (stage 1)

- Use dedicated synthetic applicants, covering over 250 applications in one registration period, and at least two test windows. Validate totals, page sizes 15/25/50, filters (period, status, kind, payment state, duplicate review), oldest/newest order, and literal search by allowed fields. Ensure a matching application beyond row 100 can be found. Summary counts include the selected period; payment and duplication counts refer only to open applications, not unique paid members or bank receipts.
- Verify the UI shows the authenticated role returned by the server; an unauthorized account sees no dashboard or personal data. Non-payment roles never see payment evidence paths or amounts. Treasury cannot search email/province or use duplicate-identity filtering. Only admin membership and superadmin can export, and only those roles can approve. Payment access follows the existing server role policy: treasurer, membership admin and superadmin. Registrar can start review, request correction, or reject application, not approve or verify payment.
- Confirm approval remains unavailable until a verified payment exists; a duplicate flag requires explicit identity-check acknowledgement. Rejecting evidence requires a note. Concurrent payment review/rejection and application review must detect already processed records. Verify the audit trail.
- Check the published sign-in screen and role-based dashboard on phone and desktop; verify approved user sign-in, sign-out clearing dashboard data and browser back-navigation. Keep the January 2027 window disabled until launch approval and complete acceptance testing. No real member data is needed for these tests.

## Member portal (stage 2)

- Confirm signed-out/disabled-window users cannot create a new application; existing accounts can view status or complete existing permitted corrections and payment evidence. A new email account may only be created during an open window through the portal login UI. Check magic-link delivery using test accounts.
- Test a verified linked member with a dummy NRA: profile is prefilled only after ownership authentication, the same NRA is locked, and new-member registration is rejected. No public lookup of NRA or another member's profile. An unlinked renewal is flagged for manual review when exact identity cannot be matched. Existing approved or open application in the selected period rejects a duplicate.
- Confirm ordinary and extraordinary categories are offered through the standard paid route. Honorary (dues-exempt) and international membership require secretariat/ART-specific handling, not an assumed payment flow.
- Save profile separately from payment; verify an open submission remains visible after a failed file upload and supports retry. Reject invalid MIME type, file size, missing or future payment date, and existing pending/verified evidence. Verify attachment year derives from application registration window, not upload date.
- Permit correction and payment evidence for an application in review; existing canonical linked NRA cannot be changed through correction. Use applicant-specific reviewer and treasurer notes, and ensure approved/rejected statuses are clearly distinguished. Profile updates are submitted for review. Final approval applies reviewed profile/contact details, retaining canonical name and NRA.
- Verify only the owner can read the profile, application history, payment notes and card. Sign-out removes private content from view. Digital card only for active linked member with an NRA, with current-period dues status based on verified dues and no fabricated NRA or payment. Test print/save to PDF and mobile form layout.

## Stage 4 results (30 December 2026)

- 31 local SQL checks passed (including two baseline defect reproductions), followed by 19 Edge-to-local-Postgres integration scenarios passed using synthetic accounts and an isolated database. Verified canonical/retired NRA, correction, allocation, payments, role isolation, duplicate admission, export, card-ready state and same-year dues protection.
- Production migration removes direct browser writes; existing 237 inactive/unlinked NRAs and 48 retired NRAs remain unchanged. No live dummy users, applications, evidence or dues created; January remains disabled.
- Remaining UAT: real email magic-link delivery using approved staging accounts; binary PDF/JPEG/PNG upload and download; signed URL expiry; printing the card from the authenticated page; browser sign-out; simultaneous live requests; separate secretariat and treasurer accounts. Do not mark launch-ready before these pass.
