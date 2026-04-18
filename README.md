# TickWise

TickWise is a personal task tracker built for days that need structure, accountability, and a visible record of follow-through. Instead of treating every day the same, the app lets you switch between custom "day types", track what got done today, and keep a rolling history of recent completions.

## What It Does

- Sign in with Google using Supabase Auth
- Create and manage multiple day types such as focus days, recovery days, or admin days
- Add and remove tasks inside each day type
- Mark tasks complete for the current day
- Review recent completion history for each task
- Sync your data across devices with Supabase
- Keep a local backup in `localStorage`
- Toggle between light and dark mode

## Tech Stack

- React 19
- Vite
- Tailwind CSS
- Supabase Auth + Database

## Project Structure

```text
tickwise/
|- public/
|- src/
|  |- App.jsx
|  |- App.css
|  |- index.css
|  `- lib/
|     `- supabase.js
|- supabase/
|  `- tickwise_sync.sql
|- package.json
`- README.md
```

## Core Experience

TickWise is organized around **day types**. Each day type represents a kind of day you want to run intentionally, for example:

- Deep work day
- Recovery day
- Admin day

Every day type has:

- a name
- a tone
- a short description
- its own task list

For each task, TickWise stores whether it was completed on a given date. That makes the app feel less like a temporary checklist and more like a running record of your habits.

## Local Development

### 1. Install dependencies

```bash
npm install
```

### 2. Add environment variables

Create a `.env` file in the project root:

```env
VITE_SUPABASE_URL=your_supabase_project_url
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
```

### 3. Set up Supabase

Run the SQL in:

```text
supabase/tickwise_sync.sql
```

This script creates:

- `profiles`
- `day_types`
- `tasks`
- `task_completions`

It also enables row-level security policies and creates a trigger to automatically create a profile when a new auth user is created.

### 4. Enable Google Auth

In your Supabase project:

1. Go to Authentication
2. Enable the Google provider
3. Add your site URL / redirect URL

TickWise uses Google OAuth for sign-in.

### 5. Start the app

```bash
npm run dev
```

### 6. Build for production

```bash
npm run build
```

## How Data Works

- User sessions are handled by Supabase Auth
- User profile data is stored in `profiles`
- Each user owns their own day types and tasks
- Task completion is stored per task, per date in `task_completions`
- If a signed-in user has no remote data yet, TickWise can seed Supabase using local starter data or a local backup

## Why TickWise Exists

Most task apps are either too soft to create pressure or too bloated to use every day. TickWise is designed to feel simple, a little sharp, and honest about whether the day actually matched the plan.

It is especially useful if you:

- work with different kinds of days
- want routines without a heavy productivity system
- care about daily consistency more than project management
- want your tracker to show patterns, not just today's intentions

## Future Ideas

- richer streak insights and analytics
- editing task names inline
- optional notes for why a task was missed
- better mobile interactions
- reminders and notifications

## Scripts

```bash
npm run dev
npm run build
npm run preview
npm run lint
```

## Author

Built by Divya.
