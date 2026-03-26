---
name: garmin-workouts-skill
description: Create and automate Garmin Connect strength workouts from training plans or routine documents using the local Garmin automation script and browser tooling. Use when you needs to map exercises to Garmin's catalog, inject the Garmin automation script, create or verify strength workouts in Garmin Connect, or troubleshoot the Garmin workout automation flow.
---

# Garmin Workout Automation Skill

This skill provides a high-fidelity, fail-fast automation system for creating Garmin Connect strength workouts using a strict **Brain-Muscle** architecture.

---

## Prerequisites & Setup

### 1. Chrome Remote Debugging
For this skill to work, Chrome must be running with remote debugging enabled (usually on port 9222).
- **Prerequisite:** Ensure `chrome://inspect/#remote-debugging` shows the browser is ready.
- **Authorization:** The browser might prompt for authorization to allow remote debugging after activating the skill or starting Chrome. You MUST accept this prompt.

### 2. MCP Server Configuration
The `chrome-devtools` MCP server must be configured with the `--autoConnect` flag to hook into your *existing* Chrome instance instead of launching a new, unauthenticated one.

**Config Example:**
```json
"mcpServers": {
  "chrome-devtools": {
    "command": "npx",
    "args": ["-y", "chrome-devtools-mcp@latest", "--autoConnect"]
  }
}
```

---

## Guidelines (The Contract)

1. **Analytical Matching (LLM Brain)**  
   The LLM is the sole intelligence in this system. It MUST:
   - Scout the live Garmin Exercise Catalog via `GarminEngine.searchExercises(query)`
   - Map EVERY exercise to an official Garmin `category` + `exerciseName`
   - Produce valid JSON before execution

2. **Strict JSON Schema (Pro Native Architecture)**  
   **`reps` is forbidden**. Use `repsMin` and optional `repsMax`.  
   The automation engine now uses Garmin's native `skipLastRestStep` logic. You do not need to unroll sets. Just define the total sets and the rest interval.

   **Warmup Rule (Compounds):** Must be a SINGLE compact block instead of 3 separate steps. Use `notes: "10 light, 6 mod, 3 heavy"` and a standard `repsMin: 6` with `sets: 3`.

   ```json
   {
     "name": "Workout Name",
     "exercises": [
       {
         "originalName": "Floor Press Warmup",
         "exerciseName": "BARBELL_FLOOR_PRESS",
         "category": "BENCH_PRESS",
         "sets": 1,
         "repsMin": 6,
         "notes": "10 light, 6 mod, 3 heavy",
         "rest": 60,
         "stepTypeId": 1
       },
       {
         "originalName": "Bulgarian Split Squat",
         "exerciseName": "DUMBBELL_BULGARIAN_SPLIT_SQUAT",
         "category": "LUNGE",
         "sets": 3,
         "repsMin": 8,
         "repsMax": 12,
         "rir": 2,
         "unilateral": true,
         "notes": "RIR 2 / 1 / 0-1",
         "rest": 120,
         "stepTypeId": 3
       }
     ]
   }
  ```
### New Properties:
- **`warmupType: "compound" | "isolation"`**: Automatically injects a single warmup step *before* the first set of the block or superset group. This ensures warmups don't repeat inside cycles.
- **`myoReps`**: Automatically creates a Myo-Reps structure.
  ```json
  "myoReps": {
    "activationReps": [18, 25],
    "miniSets": 3,
    "miniReps": 5,
    "miniRest": 20
  }
  ```
- **`unilateral: true`**: Automatically duplicates the exercise step into "(Left)" and "(Right)" variants.
  - **`restBetweenSides`**: (Optional) Rest interval in seconds *between* Left and Right sides.
  - **Best Practice**: If reps are >10, use `restBetweenSides: 15-20` to prevent cardio-limiting fatigue. This applies to both warmup and interval steps.
- **Asymmetric Supersets**: Supports mismatched set counts within a `supersetGroup`. The algorithm dynamically optimizes by creating native Garmin RepeatGroups for the common minimum number of sets and automatically generating trailing individual steps for the remaining iterations, keeping the watch UI clean and avoiding full manual unrolling.
- **Superset Rest Clarity**: For "Paired Sets" (rest after each exercise), set `rest: 60` on all exercises in the group. For "True Supersets" (no rest between A and B), set `rest: 0` on exercise A.
- **Concise Descriptions:** The script natively avoids redundancy. It only appends the `[Original Name]` if it differs significantly from the Garmin selected name. It also automatically hides single-target repetitions from the description block since Garmin natively displays them in its UI. It only renders reps in the description if a range (`repsMax`) is defined.

3. **Brain-Muscle Split**
   - **LLM (Brain)**: Scout, match, group, and enforce the Pro Native warmup structure.
   - **Script (Muscle)**: Final validation, structures native RepeatGroups with `skipLastRestStep: true` (Garmin standard: skips the trailing rest after the final set of a block so the user can transition to the next exercise at their own pace), and executes authenticated POST.

4. **Persistence & Injection**
   - If the browser is refreshed or a "Not a function" error occurs, **RE-INJECT** the `garmin_automation.js` script immediately.

5. **Final Visual Audit (MANDATORY)**
   - Once the `workoutId` is returned, construct the direct URL: `https://connect.garmin.com/app/workout/[workoutId]?workoutType=strength_training`
   - Navigate to this URL using `mcp_chrome-devtools_navigate_page`.
   - Take a snapshot or screenshot and perform a final line-by-line audit against the source document (`docs/rutina.md`) to verify:
     - Correct multi-warmup structure (10/6/3).
     - Clean descriptions (No redundant tags).
     - All RIR notes and technique standards are present.
     - "Skip Last Rest" is functioning as expected (visual check of the steps).

---

## Workflow

1. **Find or Open Garmin Page**
...
   - Find or open `https://connect.garmin.com/app/workouts`.
   - If not logged in, stop and notify the user.

2. **Scout & Validate (MANDATORY)**
   If you (the LLM) are unsure about a category or exercise name, DO NOT guess. Use `evaluate_script` to call `window.GarminEngine.searchExercises(query)`.
   
   **Common Garmin-isms:**
   - **Press**: `MILITARY_PRESS` or `STRICT_PRESS` are usually in `SHOULDER_PRESS`.
   - **Floor Press**: `BARBELL_FLOOR_PRESS` is in `BENCH_PRESS`.
   - **Lateral Raise**: Category is `LATERAL_RAISE` (not `SHOULDER_RAISE`).
   - **Pullover**: Often in `TRICEPS_EXTENSION` as `LYING_DUMBBELL_PULLOVER_TO_EXTENSION`.
   - **Curls**: Use `DUMBBELL_BICEPS_CURL` (not `DUMBBELL_CURL`).

3. **Inject & Execute**
   Load `garmin_automation.js` and call `createGarminWorkout(config)`.

---

## Exercise Scouting Protocol
1. Identify exercises that might have non-obvious Garmin names.
2. Run a search for keywords (e.g., "PULLOVER", "FLOOR", "MILITARY").
3. Use the exact `CATEGORY -> EXERCISE_NAME` returned.
4. If multiple options exist, choose the most accurate one.

---

## MCP Integration Notes
- Monitor console logs prefixed with: `[PRO-STRICT]`
