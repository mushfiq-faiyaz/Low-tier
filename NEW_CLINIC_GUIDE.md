# New Clinic Setup Guide

Follow these steps in order every time you set up this chatbot for a new clinic. You do **not** need to write or understand code—just follow the checklist below.

---

## Step 1: Copy the Project Folder & Clean Out Old Files

1. **Copy the whole project folder** and give the new folder the new clinic's name (for example, `Oakwood Dental Chatbot`).
2. **Delete the hidden `.git` folder** inside the new copy (if you see it).
   - *Why:* This removes the old clinic's history so you start with a clean GitHub project.
   - *(On Windows, turn on "Hidden items" in File Explorer → View to see `.git`.)*
3. **Delete any internal/private reports** in the main folder (such as `RanFie_Low_RAG_Privacy_Audit_Report.pdf`) so they are never uploaded to the new clinic's GitHub.
4. **Delete the entire `chroma_db` folder.**
   - *Why:* That folder holds the old clinic's saved knowledge. You will rebuild a fresh one in Step 4.
5. **Open the `docs` folder and delete all old clinic `.txt` and `.pdf` files.**
   - You can keep `README.md` inside `docs` if you like, or remove everything except the new clinic's files.

---

## Step 2: Add the New Clinic's Documents

1. Put the new clinic's information files into the **`docs`** folder.
2. Only **`.txt`** (plain text) and **`.pdf`** files are supported.
3. Recommended files:
   - `fees.txt` (or `fee_guide.pdf`) — the full price list with exact prices
   - `contact.txt` — clinic description, address, phone, email, opening hours
   - `treatments.txt` — treatment descriptions
   - `policies.txt` — cancellations, insurance, payment terms
   - `team.txt` — dentist/staff bios
4. **Important:** Only put public clinic information in `docs`. Never put patient records or private staff details here.

---

## Step 3: Edit the One Clinic Settings File (`client_config.py`)

Open **`client_config.py`** in Notepad, VS Code, or any text editor. Everything is grouped under 8 clear headings with plain-English comments:

1. **Clinic Details** — Change `CLIENT_NAME`, `CLINIC_PHONE`, `CLINIC_EMAIL`, `CLINIC_ADDRESS`, and `CURRENCY_SYMBOL` (`£`, `$`, `€`, etc.).
2. **Links** — Change `BOOKING_URL` (for the "Book Appointment" button) and `PRIVACY_POLICY_URL`.
3. **Chatbot Colours** — Change `PRIMARY_COLOR` (main button/header colour), `BORDER_COLOR`, and `BOT_BG` using hex colour codes (e.g. `#1e40af`).
4. **Greeting & Suggested Questions** — Change `WELCOME_MESSAGE`, `GREETING_REPLY`, and `QUICK_ACTIONS` (the 3 starter buttons).
5. **Daily Limits & Messages** — Adjust `MAX_DAILY_LIMIT` (per visitor per day), `DAILY_LIMIT_PER_IP` (server limit per IP per day), `SESSION_TTL`, and `LIMIT_MESSAGE`.
6. **Emergency & Fallback Wording** — Update `EMERGENCY_MESSAGE`, `EMERGENCY_NOTICE`, `FOOTER_NOTICE`, `FALLBACK_MSG`, and `FRIENDLY_ERROR_MSG` (for example, change `999` / `A&E` if the clinic is outside the UK).
7. **Instant Answers** — Update `broad_pricing` (the 4 example prices) and the opening hours (`hours_weekend`, `hours_evening`, `hours_weekday`).
8. **AI Instructions (System Prompt)** — Review `SYSTEM_PROMPT` if the clinic is not a dental clinic.

> **Never put secret API keys, passwords, or `ALLOWED_ORIGINS` inside `client_config.py`.** Those go in `.env` (for your computer) and Render's Environment Variables (online).

Save `client_config.py` when finished.

---

## Step 4: Rebuild the Knowledge Base

Open a terminal (Command Prompt or PowerShell) inside the new clinic's folder and run these two commands:

1. Activate your Python environment (if you use `.venv`):
   ```powershell
   .\.venv\Scripts\Activate.ps1
   ```
2. Rebuild the knowledge database from `docs/`:
   ```powershell
   python ingest.py
   ```
   Wait until you see: `✅ Success! Database rebuilt with ... chunks.`
3. Verify the database matches the new clinic:
   ```powershell
   python verify_db.py
   ```
   Confirm it prints: `✅ SUCCESS: Database is healthy with ... chunks for '<New Clinic Name>'.`

---

## Step 5: Set Up Your Local Secret Keys & Test on Your Computer

1. Copy **`.env.example`** and rename the copy to **`.env`**.
2. Open `.env` and paste your secret keys:
   - `GROQ_API_KEY=...`
   - `COHERE_API_KEY=...`
   - `OPENROUTER_API_KEY=...`
   - `AUTH_TOKEN=...` *(optional password for manual testing; leave blank or make up a random word/code)*
   - `ALLOWED_ORIGINS=` *(leave blank while testing on your own computer)*
3. Test that your AI keys work:
   ```powershell
   python test_models.py
   ```
4. Start the chatbot locally:
   ```powershell
   python api.py
   ```
5. Open your web browser and check:
   - **`http://127.0.0.1:8000/health`** — Should show a green **Ready** badge.
   - **`http://127.0.0.1:8000/`** — Click the chat bubble in the bottom-right corner, accept the welcome notice, and test:
     - The clinic name, colours, and "Book Appointment" button
     - The 3 quick-action buttons
     - Asking for the phone number, address, opening hours, and prices from your new documents.
6. Press `Ctrl + C` in the terminal to stop the local server when you're done testing.

---

## Step 6: Put It on GitHub

1. Open **`render.yaml`** and change line 3 (`name: ranfie-rag-low`) to a unique name for this clinic (e.g. `oakwood-dental-rag`).
2. Create a **new empty repository** on GitHub.
3. In the terminal inside the clinic's folder, run:
   ```powershell
   git init
   git status
   ```
   **Check `git status` carefully:** make sure **`.env` is NOT listed** (it is hidden automatically by `.gitignore`), and make sure **`chroma_db/` and `docs/` ARE listed**.
4. Commit and push to your new GitHub repository:
   ```powershell
   git add .
   git commit -m "Initial setup for new clinic"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<new-repo-name>.git
   git push -u origin main
   ```

---

## Step 7: Put It Online with Render

1. Log in to **Render** (`https://render.com`) and click **New + → Web Service** (or **Blueprint** if using `render.yaml`).
2. Connect the **new GitHub repository** you just created.
3. Confirm the settings match `render.yaml`:
   - **Runtime:** Python 3 (`3.11.9`)
   - **Build Command:** `pip install -r requirements.txt`
   - **Start Command:** `uvicorn api:app --host 0.0.0.0 --port $PORT`
   - **Health Check Path:** `/health`
4. In Render, open **Environment** and add these **5 Environment Variables**:
   - `GROQ_API_KEY` — your Groq key
   - `COHERE_API_KEY` — your Cohere key
   - `OPENROUTER_API_KEY` — your OpenRouter key
   - `AUTH_TOKEN` — optional admin/testing token
   - `ALLOWED_ORIGINS` — comma-separated list of website addresses allowed to use this chat, with **no trailing slashes**, for example:
     `https://oakwood-dental-rag.onrender.com,https://www.oakwooddental.co.uk`
5. Click **Deploy** and wait for the service to go live.

---

## Step 8: Test It Live

1. Open `https://<your-render-service>.onrender.com/health` in your browser and wait until it says **Ready**.
2. Open `https://<your-render-service>.onrender.com/` and test the chat widget just like you did locally.
3. To add the chatbot to the clinic's real website, paste this line before `</body>` on their site:
   ```html
   <script src="https://<your-render-service>.onrender.com/widget.js"></script>
   ```
4. Open the clinic's real website and send a test message. Make sure it replies normally and does **not** say *"This chat is not available on this website."* (If it does, check `ALLOWED_ORIGINS` in Render for typos or trailing `/` slashes.)
