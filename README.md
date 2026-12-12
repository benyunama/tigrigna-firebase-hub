# Tigrigna Heritage Hub — Shared Multi-App Firebase Backend

One shared, language-centered Cloud Firestore project (**`tigrigna-heritage-hub`**, region `eur3`) designed to power offline-first crowdsourcing across all your Tigrigna language apps with zero mandatory sign-in and moderation-first quality control.

---

## 1. Shared Multi-App Data Model

Every app uses the exact same collection path — simply change **`appId`**:

```text
apps/{appId}/submissions/{submissionId}
apps/{appId}/feedback/{feedbackId}   (write-only anti-spam feedback inbox)
apps/{appId}/meta/{docId}            (optional read-only metadata, admin-managed)
```

### Unified LEON Apps Registry (`com.leonapps.*`)
| App | Package ID | `appId` | Live Web App |
|---|---|---|---|
| **LEON Proverbs (`ጥንታዊ ምስላታት`)** | `com.leonapps.proverbs` | `proverbs` (`tigrigna-proverbs`) | https://tigrigna-heritage-hub.web.app/ |
| **LEON Scramble (`ቃል ህነጽ`)** | `com.leonapps.scramble` | `scramble` (`fidel-scramble`) | https://tigrigna-heritage-hub.web.app/scramble |
| **LEON Riddles (`ሕንቅልሕንቅሊተይ · 155`)** | `com.leonapps.riddles` | `riddles` (`tigrigna-riddles`) | https://tigrigna-heritage-hub.web.app/riddles |
| **LEON AI (`LEON AI`)** | `com.leonapps.ai` | `ai` (`leon-ai`) | https://tigrigna-heritage-hub.web.app/ai |

### Additional Heritage `appId` Slugs
| App | `appId` | Example Content (`text` / `feedback`) |
|---|---|---|
| **Tigrigna Dictionary (`ዓውዲ ቃላት`)** | `awdi-qalat` | New words or regional expressions |
| **Tigrigna Synonyms (`ሊቀ ቃላት`)** | `liqe-qalat` | Tigrigna synonym pairs / explanations |
| **Plants & Botanical Names** | `tigrigna-plants` | Local Tigrigna plant names & traditional uses |

### Submission Document Schema (`apps/{appId}/submissions/{submissionId}`)
All 8 fields are strictly validated by [firestore.rules](file:///C:/Users/a3225485/.gemini/antigravity/scratch/tigrigna-firebase-hub/firestore.rules):

| Field | Type | Rules & Constraints |
|---|---|---|
| `text` | `string` | **Required.** `10–280` chars (trimmed `>= 10`), strictly Ge'ez script (`ሀ-፼`), digits, whitespace & standard punctuation; zero Latin letters (`A-Za-z`) or `<`/`>`. |
| `meaning` | `string` | **Optional** (`""` allowed). `0–400` chars, no URLs or HTML tags. |
| `theme` | `string` | Normalized slug (`^[a-z0-9_-]{1,40}$`, e.g., `wisdom`, `general`). |
| `contributorName` | `string` | **Optional** (`""` for anonymous). `0–40` chars, no URLs or HTML tags. |
| `status` | `string` | **Always `"pending"` on client create.** Public apps can ONLY read documents where `status == "approved"`. |
| `clientId` | `string` | Anonymous random install ID (`8–64` chars, zero PII). |
| `appVersion` | `string` | Client app version (e.g. `"5.6.0"`). |
| `createdAt` | `timestamp` | Enforced equal to server `request.time`. |

### Write-Only Feedback Schema (`apps/{appId}/feedback/{feedbackId}`)
Strictly write-only from clients (`allow get, list, update, delete: if false;`) — only you can read comments in Firebase Console under `apps -> proverbs -> feedback`:
- `message`: `10–500` chars (Ge'ez, English, or mixed); server rules block URLs (`http`/`www`/TLDs), emails (`@`), and HTML tags (`< >`).
- `category`: one of `feedback`, `bug`, `correction`, `other`.
- `senderName`: optional (`0–40` chars, blank = anonymous; blocks URLs/emails/HTML).
- `status`: enforced `"new"` on create.
- `clientId`, `appVersion`, `createdAt == request.time`.
- Client module: [feedback-sync.js](file:///C:/Users/a3225485/.gemini/antigravity/scratch/tigrigna-firebase-hub/feedback-sync.js) (includes 60s cooldown, max 5/day, duplicate guard, char-flood blocking, and offline outbox auto-sync).

---

## 2. How to Plug Any Other App Into This Backend (3 Steps)

1. Copy [community-sync.js](file:///C:/Users/a3225485/.gemini/antigravity/scratch/tigrigna-firebase-hub/community-sync.js) into your app's web assets folder and load `<script src="./community-sync.js"></script>`.
2. Initialize with your app's slug:
   ```js
   TigrignaCommunity.init({
     appId: 'tigrigna-riddles', // or 'awdi-qalat', 'liqe-qalat', 'tigrigna-plants'
     appVersion: '1.0.0'
   });
   ```
3. Call the offline-first helpers:
   - `TigrignaCommunity.validateContribution({ text, meaning, contributorName, theme })`
   - `await TigrignaCommunity.submitContribution({ text, meaning, contributorName, theme })` (auto-queues in `localStorage` if offline and flushes when back online)
   - `await TigrignaCommunity.syncApproved()` (pulls up to 100 approved items and caches them in `localStorage` for offline use)
   - `TigrignaCommunity.getCachedApproved()` (reads offline cache synchronously)

For Android WebView APKs, add `<uses-permission android:name="android.permission.INTERNET" />` and `<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />` to `AndroidManifest.xml` (apps continue working 100% offline whenever there is no internet).

---

## 3. How to Moderate & Approve Community Submissions

1. Open Firebase Console -> **Firestore Database** for **`tigrigna-heritage-hub`**:
   https://console.firebase.google.com/project/tigrigna-heritage-hub/firestore
2. Navigate to `apps` -> `tigrigna-proverbs` -> `submissions`.
3. Filter by `status == "pending"` to review newly submitted proverbs.
4. To publish a proverb to everyone who syncs, change its `status` field from **`pending`** to **`approved`** (or delete/set to **`rejected`** to hide spam).
5. Nobody can edit, delete, or self-approve documents from the client app — moderation is 100% controlled by you in Firebase Console.

---

## 4. Live Web App (PWA) & Redeploying via CLI

- **Live Web App URL:** https://tigrigna-heritage-hub.web.app
- **Multi-app Hosting layout:** Proverbs is served at the root (`public/`). You can drop future web apps into subfolders such as `public/riddles/` or `public/dictionary/` and deploy them under the same domain (`/riddles`, `/dictionary`) with zero conflicts.

From this directory:
```powershell
$nodeBin = "$env:LOCALAPPDATA\EriAndroidTools\node-v22.23.5-win-x64"
$env:PATH = "$nodeBin;$env:PATH"
# Deploy Firestore rules & indexes
& "$nodeBin\npx.cmd" -y firebase-tools@latest deploy --only firestore --project tigrigna-heritage-hub --non-interactive
# Deploy Web App (Hosting)
& "$nodeBin\npx.cmd" -y firebase-tools@latest deploy --only hosting --project tigrigna-heritage-hub --non-interactive
```
