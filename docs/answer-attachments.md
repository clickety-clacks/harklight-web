# Files in answers and Chat

With the `attachments` configuration flag enabled, select an answer and use
the paperclip inside the bottom right of its optional note or written
Reply/Other field to add images or documents. The paperclip is labelled
**Attach a file to answer**. Attached files appear below the text on the same
continuous surface, with space reserved for the paperclip. No attachment row
appears until a file is attached. Groups, custom forms without a shared answer
text field, and plain choices with notes off keep a paperclip below their answer
controls. That area gains a field surface only once a file is attached. Files
belong to the whole answer. Paste an image directly into its text field. The
attachment list shows image thumbnails and a Remove button before sending.
Uploads start immediately;
wait for them to finish before sending. An upload failure is shown beside the
attachments and the file can be attached again.

Chat keeps its existing file picker and also accepts pasted images. Pasted
images upload immediately and can be removed before sending. Removing a staged
file or abandoning an answer draft discards its upload. Chat drafts keep their
files while closed and resume an in-flight paste upload when reopened.
Submitted answers and Chat replies display image previews and downloadable file
rows. Downloads use the existing account connection and file endpoint.

The client stages answer files with `POST /v2/files` and sends their handles as
optional top-level `file_ids` on `POST /v2/items/{id}/answer`, alongside the
existing choice, comment or form fields. Retry preserves the answer payload and
idempotency key. Reads retain optional terminal-level `files` in the same shape
as Chat files. Answers without attachments omit `file_ids`. No new client file
limits are introduced; Server upload limits continue to apply. Turning the
`attachments` flag off hides the controls and prevents paste uploads.
