# Prompt

Paste this into your coding agent, in an empty folder.

```text
Set up this form backend in my Catalyst by Zoho project, for my static site:
https://github.com/srinathpasupathi/catalyst-form-backend

1. Clone the repo. Read AGENTS.md and README.md before you change anything.
2. Check that Node is version 22 or later, then run "npm run setup" and "npm test". Stop if a test fails.
3. Ask me which forms I need, their fields, and the address of my site. Edit only functions/form_backend/forms.js for this, and run the tests again. The tests use the example forms, so tell me which failures come only from changed forms.
4. Check that the Catalyst CLI is installed and that I am logged in. If not, tell me what to run. Do not ask me for passwords.
5. Show me my Catalyst projects and ask which one to use. Do not pick one yourself.
6. Walk me through README steps 1 and 2 in the console: the tables Submissions and RateLimits with every column, Is Unique on submission_key and bucket_key, no permissions for App User, and a verified sender address in Mail. Create the tables for me only if you have a tool for it, and show me the list first.
7. In functions/form_backend, copy catalyst-config.example.json to catalyst-config.json. Put a new random value in OWNER_KEY and ask me for MAIL_FROM and MAIL_TO. Do not print the key and do not commit the file.
8. Run "catalyst init" for the project I chose. Keep the catalyst.json from the repo.
9. Show me what you are about to deploy and wait for my yes. Then run "catalyst deploy --only functions:form_backend".
10. Connect my form to the address, with the hidden "website" field from the examples. If my site uses fetch, tell me what to add in Authorized Domains.
11. Go through README step 6 with me, then help me schedule the cleanup from step 7.

Keep the unique columns, the counting before the comparison, the last address in x-forwarded-for, the CSV escaping and the pinned @zcatalyst versions as they are.

Changes I want: (none)
```
