# Cairn

A private money tracker for iPhone. Your month is a wall, each category is a block in it, and
the space left at the top is what's left to spend.

It is a small website that installs to the Home Screen and works offline. Records are kept on
the phone and, if you turn on cloud storage, in a database in your own Cloudflare account. You can
share it with others, and everyone has their own records.

`site/` is the whole app. Upload it as it is; there is nothing to build.

## Put it online

Do this on a computer, at [dash.cloudflare.com](https://dash.cloudflare.com). The free plan is enough.

1. Open **Workers & Pages** and choose **Create application**, **Get started**, then
   **Drag and drop your files**.
2. Name the project, drop in the `site` folder, and choose **Deploy site**.
   The app is now at `your-name.pages.dev`.

Already had the first version online? Open that project, choose **Create a new deployment**, and
drop the `site` folder in. The address stays the same and your records carry over.

## Store your records in Cloudflare

1. Open **D1 SQL database** and choose **Create Database**. Call it anything, such as `cairn`.
2. Go back to your project in **Workers & Pages**. Choose **Settings**, **Bindings**, **Add**,
   then **D1 database bindings**.
3. Set the variable name to `DB`, in capitals, and pick the database.
4. Choose **Create a new deployment** and drop `site` in again, so the change takes effect.
5. In Cairn, open **Settings**, then **Cloud storage**, and choose a name and a password. Do this
   straight away: the first person to do it owns the database.

Cairn makes its own tables. On another device, open the app and choose **Sign in**.

**Repeating entries.** With cloud storage on, Cairn checks for changes from your other devices before
it adds one that's due. Without a connection it waits, and shows it under **Coming up** until then.

**Reading the records.** In the database's console, run
`SELECT * FROM entries ORDER BY person, date DESC;`

**Forgotten password.** If you're still signed in somewhere, choose a new one there: **Settings**,
**Cloud storage**, **Change your name or password**. If not, make up a code from capital letters and
numbers, put it in place of `MYCODE234` below, and run this in the console. Then choose **Sign in**
and **I have an invitation** in Cairn, and enter your code. Your records are not affected.

    UPDATE people SET code = 'MYCODE234', code_ends = 9999999999999 WHERE owner = 1;

**Undoing a mistake.** D1 can put a database back to any point in the last 7 days on the free
plan. Look for Time Travel in Cloudflare's documentation.

**Who can see them.** Nothing can be read without a password, or without access to your
Cloudflare account. Records are not encrypted from Cloudflare itself.

## Share it with others

Each person has their own name, password and records, and can't see anyone else's. Only people you
invite can join.

1. In Cairn, open **Settings**, then **People**, and choose **Invite someone**. Enter their name.
2. Tap **Send it**. The message has a link and a code, which works once within 7 days.
3. They open the link. On an iPhone they add Cairn to the Home Screen first, and enter the code there.

If someone forgets their password, tap their name in **People** and choose **Make a code**. **Remove**
deletes their records from the database for good.

You run the database, so you could read everyone's records in Cloudflare. Cairn tells people this
before they join.

**Sharing a phone.** Sign out in **Settings**, **Cloud storage** before someone else signs in. That
clears your records from the phone, and they come back when you next sign in.

## Only recording income and expenses?

Turn off **Accounts** in **Settings**. Balances, net worth and moving money disappear from every
screen. Nothing is deleted, so you can turn it on again at any time.

## See where it goes

In **Insights**, choose a week, month or year and tap a category. It opens with everything in it for
that period. The button beside the number of entries sorts them by date or by amount, highest or lowest
first. **Totals by note** adds up the ones with the same note, so you can see what all those lunches come
to. Tap a note for the entries behind it.

**All entries**, beside **Where it went**, does the same for everything you spent or received.

## Install it on the iPhone

1. Open the address in Safari.
2. Tap **Share**. If you can't see it, open the menu beside the address first.
3. Tap **Add to Home Screen**, leave **Open as Web App** on, and tap **Add**.
4. Open Cairn from its icon once while you're online. After that it works offline.

Do this before recording anything. Safari and the installed app keep separate records.

### Added it before version 2.2?

Since iOS 26, the way older versions were set up makes the iPhone blur the top of the app. Cairn hides
the blur by keeping that part of the screen plain, which takes up a little room. To be rid of it
completely the app has to be added again, because the iPhone only reads that setting then.

1. **Deleting the app deletes the records it holds, so make sure they're safe first.** In Cairn, open
   **Settings**. If **Cloud storage** says On, open it and check that everything is saved.
   Otherwise choose **Save a backup file**, then **Save to Files**.
2. Delete Cairn from the Home Screen and add it again with the steps above.
3. Choose **Sign in**. Or tap **Start**, then use **Settings**, **Restore from a backup file**.

## Bring in records from Money Tracker

1. In Cairn, open **Settings**, then **Bring in old records**.
2. Choose a CSV or Excel file, or paste your entries in as text. Each row needs a date and an
   amount.
3. Check the preview, the categories and the accounts, then bring them in.
4. Compare the month's total in **Insights** with the old app.
5. If you use accounts, open each one at the end and set what it holds today. Cairn works out the rest.

Bringing in the same thing twice adds nothing, and an import can be removed again from the same
screen.

Cairn keeps one currency, so rows in another one are left out. So is money you lent or borrowed,
because it's neither spent nor received. The preview says how many rows that is.

Money Tracker can export a file from its own **Settings**, but that needs their Premium plan.
These ways are free:

- **Its AI assistant.** Ask for one month at a time and paste the answer into Cairn. The free
  version allows a limited number of chats a day, and questions go to Google. A good one is:
  *List every transaction in December 2026 as CSV with the columns Date, Type, Category, Amount,
  Currency, Account, Note. Write dates like 2026-12-29. Include every entry and leave out totals.*
- **Screenshots** of each month's list, typed up as a CSV file.
- **An iPhone backup** made on a computer with Apple's free Apple Devices app. The old app's
  records can then be taken out of it. Leave **Encrypt local backup** off, and remember the backup
  holds everything on the phone.
- **The developer.** Their privacy policy offers a portable copy of your data where the law gives
  you that right. This only helps if you signed in, because otherwise they have nothing to send.

The backup has been tried with a real copy of Money Tracker. The assistant hasn't yet.

## Change something later

Edit the files in `site/`, then commit and push. GitHub runs every check and, if they all pass, puts
the new version online. Follow it on the repository's **Actions** tab. Cairn offers the update the
next time it opens on your phone.

- **If a check fails**, nothing is deployed and the version online stays as it was. The run's page
  says what went wrong.
- **Any branch other than the main one** is checked but not deployed.
- **To go back to an earlier version**, open the project's **Deployments** in Cloudflare and choose
  **Rollback to this deployment** from that version's menu. Versions before 3.0 can't read the
  database as it is now. They start a new one beside it, and phones ask for a password to fill it.
- **After changing how something looks**, check it on the iPhone too. The checks run in Chrome, and
  Safari can differ.

### Setting up GitHub, once

The project has to exist in Cloudflare first, as in **Put it online** above. Then
[test-and-deploy.yml](.github/workflows/test-and-deploy.yml) needs to know where to deploy.

1. In Cloudflare, open [API Tokens](https://dash.cloudflare.com/?to=/:account/api-tokens). Choose
   **Create Token**, then **Get started** under **Custom Token**. Give it a name and one permission:
   **Account**, **Cloudflare Pages**, **Edit**. Choose **Continue to summary**, then **Create Token**,
   and copy it. It's only shown once.
2. Open **Workers & Pages** and copy the **Account ID** under **Account Details**. Note the
   project's name too, exactly as it's listed. Its address should end in `pages.dev`.
3. In the GitHub repository, open **Settings**, **Secrets and variables**, **Actions**, and add:

   | Tab | Name | Value |
   | --- | --- | --- |
   | Secrets | `CLOUDFLARE_API_TOKEN` | the token |
   | Secrets | `CLOUDFLARE_ACCOUNT_ID` | the account ID |
   | Variables | `CLOUDFLARE_PROJECT` | the project's name |

The database stays connected as it is. A private repository is best, because each run's log shows
the app's address.

### What's in the database

- `people` has a row for everyone who can sign in. Passwords aren't in it, only a fingerprint that
  can't be turned back into one.
- `person_records` has every record as JSON, beside whose it is, its kind and its id. The app can
  change what it keeps without the database having to change too, which matters when some phones are
  still on an older version.
- `entries` isn't a table but a view, which shows the records as plain columns for reading.

A database from before version 3.0 is brought up to date by itself, the first time the new version
runs. Everything in it becomes yours, under the name **Cairn** until you choose another.

### Without GitHub

Raise `VERSION` at the top of `site/sw.js`, because phones keep the old copy until it changes. Then
choose **Create a new deployment** in the Cloudflare project and drop `site` in.

## Run it on a computer

This needs Node 22.13 or later and nothing else. It uses a temporary database that is emptied
when it stops.

    node tests/server.mjs

If `node` isn't found but Visual Studio is installed, it comes with a copy. Look in
`MSBuild\Microsoft\VisualStudio\NodeJs` inside the Visual Studio folder.

- `http://localhost:8420/` is the app, and `http://localhost:8420/?demo` has sample records.
- `node tests/run.mjs` runs every check GitHub does, in about half a minute. It needs Google Chrome.
