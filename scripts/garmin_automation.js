/**
 * Garmin Workout Automation - PRO STRICT FINAL
 *
 * Philosophy:
 * - The LLM is the Brain: it maps exercises and produces strict JSON.
 * - This script is the Muscle: it validates, structures, and posts.
 * - No guessing, no fuzzy fallback, no silent defaults.
 */

(function () {
    const STEP_TYPES = {
        1: { stepTypeId: 1, stepTypeKey: "warmup", displayOrder: 1 },
        2: { stepTypeId: 2, stepTypeKey: "cooldown", displayOrder: 2 },
        3: { stepTypeId: 3, stepTypeKey: "interval", displayOrder: 3 },
        4: { stepTypeId: 4, stepTypeKey: "recovery", displayOrder: 4 },
        5: { stepTypeId: 5, stepTypeKey: "rest", displayOrder: 5 },
        6: { stepTypeId: 6, stepTypeKey: "repeat", displayOrder: 6 }
    };

    let cachedCatalog = null;

    const fetchCatalog = async () => {
        if (cachedCatalog) return cachedCatalog;

        const res = await fetch("https://connect.garmin.com/web-api/web-data/exercises/Exercises.json");
        if (!res.ok) {
            throw new Error(`STRICT FAIL: Could not fetch Garmin catalog(${res.status})`);
        }

        const data = await res.json();
        if (!data?.categories || typeof data.categories !== "object") {
            throw new Error("STRICT FAIL: Garmin catalog response is malformed");
        }

        cachedCatalog = data.categories;
        return cachedCatalog;
    };

    const isPositiveInteger = (n) => Number.isInteger(n) && n > 0;
    const isNonNegativeInteger = (n) => Number.isInteger(n) && n >= 0;

    const ensureWorkoutPage = () => {
        const isCorrectOrigin = location.origin === "https://connect.garmin.com";
        const isCorrectPath = location.pathname.startsWith("/app/workouts");

        if (!isCorrectOrigin || !isCorrectPath) {
            throw new Error("STRICT FAIL: Wrong page. Open https://connect.garmin.com/app/workouts first.");
        }
    };

    const getCSRF = () => {
        const token = document.querySelector('meta[name="csrf-token"]')?.content;
        if (!token) {
            throw new Error("STRICT FAIL: No CSRF token found. Are you logged in to Garmin Connect?");
        }
        return token;
    };

    const buildDescription = (ex) => {
        const lines = [];

        // Only include the original name if it differs from the Garmin selected name
        // (to avoid redundant info since Garmin displays the matched name natively)
        if (ex.originalName) {
            const garminClean = (ex.exerciseName || "").replace(/_/g, '').toLowerCase();
            const origClean = ex.originalName.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
            if (garminClean !== origClean) {
                lines.push(`[${ex.originalName}]`);
            }
        }

        // Only add reps if there is a range, since single target reps are natively displayed by Garmin
        if (ex.repsMax !== undefined && ex.repsMax !== ex.repsMin) {
            lines.push(`${ex.repsMin}-${ex.repsMax} reps`);
        }

        if (ex.rir !== undefined && ex.rir !== null) {
            lines.push(`RIR ${ex.rir}`);
        }

        if (ex.notes) {
            lines.push(ex.notes);
        }

        return lines.join("\n").trim();
    };

    const validateExercise = (catalog, ex) => {
        // Enforce schema contract
        if ("reps" in ex) {
            throw new Error(`STRICT FAIL: Use repsMin, not reps, for "${ex.originalName || "Unknown"}"`);
        }

        if (!ex.originalName || typeof ex.originalName !== "string") {
            throw new Error(`STRICT FAIL: originalName is required and must be a string`);
        }

        if (!ex.category || typeof ex.category !== "string") {
            throw new Error(`STRICT FAIL: Missing or invalid category for "${ex.originalName}"`);
        }

        if (!ex.exerciseName || typeof ex.exerciseName !== "string") {
            throw new Error(`STRICT FAIL: Missing or invalid exerciseName for "${ex.originalName}"`);
        }

        if (!isPositiveInteger(ex.sets)) {
            throw new Error(`STRICT FAIL: Invalid sets(${ex.sets}) for "${ex.originalName}"`);
        }

        // Strictly allow only supported exercise types
        if (![1, 3].includes(ex.stepTypeId)) {
            throw new Error(
                `STRICT FAIL: Only stepTypeId 1(warmup) and 3(interval) are allowed for "${ex.originalName}"`
            );
        }

        if (!isPositiveInteger(ex.repsMin)) {
            throw new Error(`STRICT FAIL: Invalid repsMin(${ex.repsMin}) for "${ex.originalName}"`);
        }

        if (
            ex.repsMax !== undefined &&
            (!isPositiveInteger(ex.repsMax) || ex.repsMax < ex.repsMin)
        ) {
            throw new Error(
                `STRICT FAIL: Invalid rep range(${ex.repsMin} - ${ex.repsMax}) for "${ex.originalName}"`
            );
        }

        if (ex.rest !== undefined && !isNonNegativeInteger(ex.rest)) {
            throw new Error(`STRICT FAIL: Invalid rest(${ex.rest}) for "${ex.originalName}"`);
        }

        if (ex.restBetweenSides !== undefined && !isNonNegativeInteger(ex.restBetweenSides)) {
            throw new Error(`STRICT FAIL: Invalid restBetweenSides(${ex.restBetweenSides}) for "${ex.originalName}"`);
        }

        if (ex.warmupType !== undefined && !["compound", "isolation"].includes(ex.warmupType)) {
            throw new Error(`STRICT FAIL: Invalid warmupType for "${ex.originalName}". Use "compound" or "isolation".`);
        }

        if (ex.myoReps !== undefined) {
            const m = ex.myoReps;
            if (!isPositiveInteger(m.miniSets) || !isPositiveInteger(m.miniReps) || !isNonNegativeInteger(m.miniRest)) {
                throw new Error(`STRICT FAIL: Invalid myoReps configuration for "${ex.originalName}"`);
            }
        }

        if (ex.rir !== undefined && ex.rir !== null && typeof ex.rir !== "number") {
            throw new Error(`STRICT FAIL: Invalid rir(${ex.rir}) for "${ex.originalName}"`);
        }

        if (ex.notes !== undefined && ex.notes !== null && typeof ex.notes !== "string") {
            throw new Error(`STRICT FAIL: Invalid notes for "${ex.originalName}"`);
        }

        if (ex.supersetGroup !== undefined && ex.supersetGroup !== null && typeof ex.supersetGroup !== "string") {
            throw new Error(`STRICT FAIL: Invalid supersetGroup for "${ex.originalName}"`);
        }

        // Validate against live Garmin catalog
        const category = catalog[ex.category];
        if (!category) {
            throw new Error(`STRICT FAIL: Unknown Garmin category "${ex.category}" for "${ex.originalName}"`);
        }

        if (!category.exercises || typeof category.exercises !== "object") {
            throw new Error(`STRICT FAIL: Garmin category "${ex.category}" has no exercises object`);
        }

        if (!category.exercises[ex.exerciseName]) {
            throw new Error(
                `STRICT FAIL: Exercise "${ex.exerciseName}" not found in category "${ex.category}" for "${ex.originalName}"`
            );
        }
    };

    const createRestDTO = (seconds, childId, order) => ({
        type: "ExecutableStepDTO",
        stepOrder: order,
        childStepId: childId,
        stepType: STEP_TYPES[5],
        endCondition: { conditionTypeId: 2, conditionTypeKey: "time" },
        endConditionValue: seconds,
        targetType: null
    });

    const createStepDTO = (ex, childId, order) => ({
        type: "ExecutableStepDTO",
        stepOrder: order,
        childStepId: childId,
        stepType: STEP_TYPES[ex.stepTypeId],
        description: buildDescription(ex),
        endCondition: { conditionTypeId: 10, conditionTypeKey: "reps" },
        endConditionValue: ex.repsMin,
        targetType: { workoutTargetTypeId: 1, workoutTargetTypeKey: "no.target" },
        category: ex.category,
        exerciseName: ex.exerciseName
    });

    const validateSupersetContinuity = (exercises) => {
        const seenClosedGroups = new Set();
        let currentSuperset = null;

        for (const ex of exercises) {
            const nextSuperset = ex.supersetGroup ?? null;

            if (nextSuperset !== currentSuperset) {
                if (currentSuperset) {
                    seenClosedGroups.add(currentSuperset);
                }

                currentSuperset = nextSuperset;

                if (currentSuperset && seenClosedGroups.has(currentSuperset)) {
                    throw new Error(`STRICT FAIL: Superset group "${currentSuperset}" is not consecutive`);
                }
            }
        }
    };

    const buildBlocks = (exercises) => {
        return exercises.reduce((acc, ex) => {
            if (
                ex.supersetGroup &&
                acc.length &&
                acc.at(-1)[0]?.supersetGroup === ex.supersetGroup
            ) {
                acc.at(-1).push(ex);
            } else {
                acc.push([ex]);
            }
            return acc;
        }, []);
    };

    const buildWorkoutPayload = async (config) => {
        ensureWorkoutPage();

        if (!config || typeof config !== "object") throw new Error("STRICT FAIL: Config object is required");
        if (!config.name || typeof config.name !== "string") throw new Error("STRICT FAIL: Workout name is required");
        if (!Array.isArray(config.exercises) || config.exercises.length === 0) throw new Error("STRICT FAIL: No exercises provided");

        const catalog = await fetchCatalog();
        validateSupersetContinuity(config.exercises);
        const blocks = buildBlocks(config.exercises);

        let globalOrder = 1;
        let childCounter = 1;

        const workoutSteps = blocks.map((group) => {
            group.forEach((ex) => validateExercise(catalog, ex));

            const setCounts = [...new Set(group.map((x) => x.sets))];
            const isAsymmetric = setCounts.length > 1;
            const maxSets = Math.max(...setCounts);
            const minSets = Math.min(...setCounts);

            const processExercise = (ex, stepsArray, currentIteration = 1) => {
                if (currentIteration > ex.sets) return;

                if (ex.myoReps) {
                    const m = ex.myoReps;
                    // 1. Activation set
                    const activationEx = { 
                        ...ex, 
                        originalName: `${ex.originalName} (Activation)`,
                        repsMin: Array.isArray(m.activationReps) ? m.activationReps[0] : m.activationReps,
                        repsMax: Array.isArray(m.activationReps) ? m.activationReps[1] : undefined,
                        notes: `MYO-REPS: Activation set. Target ${Array.isArray(m.activationReps) ? m.activationReps.join("-") : m.activationReps} reps.`
                    };
                    stepsArray.push(createStepDTO(activationEx, childCounter++, globalOrder++));
                    if (m.miniRest > 0) stepsArray.push(createRestDTO(m.miniRest, childCounter++, globalOrder++));

                    // 2. Mini-sets repeat group
                    const miniSetEx = {
                        ...ex,
                        originalName: `${ex.originalName} (Mini-Set)`,
                        repsMin: m.miniReps,
                        repsMax: undefined,
                        notes: `MYO-REPS: Mini-set of ${m.miniReps} reps.`
                    };
                    
                    const innerMiniSteps = [createStepDTO(miniSetEx, childCounter++, globalOrder++)];
                    if (m.miniRest > 0) innerMiniSteps.push(createRestDTO(m.miniRest, childCounter++, globalOrder++));

                    stepsArray.push({
                        type: "RepeatGroupDTO",
                        stepOrder: globalOrder++,
                        childStepId: childCounter++,
                        stepType: STEP_TYPES[6],
                        numberOfIterations: m.miniSets,
                        workoutSteps: innerMiniSteps,
                        endCondition: { conditionTypeId: 7, conditionTypeKey: "iterations" },
                        smartRepeat: false,
                        skipLastRestStep: true
                    });
                    
                    return; // Myo-reps handled
                }

                if (ex.unilateral) {
                    const leftEx = { ...ex, originalName: `${ex.originalName} (Left)` };
                    const rightEx = { ...ex, originalName: `${ex.originalName} (Right)` };
                    stepsArray.push(createStepDTO(leftEx, childCounter++, globalOrder++));
                    if ((ex.restBetweenSides ?? 0) > 0) {
                        stepsArray.push(createRestDTO(ex.restBetweenSides, childCounter++, globalOrder++));
                    }
                    stepsArray.push(createStepDTO(rightEx, childCounter++, globalOrder++));
                } else {
                    stepsArray.push(createStepDTO(ex, childCounter++, globalOrder++));
                }
                
                if ((ex.rest ?? 0) > 0) {
                    stepsArray.push(createRestDTO(ex.rest, childCounter++, globalOrder++));
                }
            };

            const blockSteps = [];

            // 1. Handle Warmups (Grouped)
            group.forEach((ex) => {
                if (ex.warmupType) {
                    const isCompound = ex.warmupType === "compound";
                    const warmupReps = isCompound ? 10 : 12; // Base high rep target just to satisfy the endCondition 
                    const warmupNotes = isCompound 
                        ? "1x10(Light) -> 1x6(Mod) -> 1x3(Heavy)"
                        : "1x10-12(Light)";
                    const warmupIterations = isCompound ? 3 : 1;

                    const warmupEx = { 
                        ...ex, 
                        sets: warmupIterations, 
                        stepTypeId: 1,
                        repsMin: warmupReps,
                        repsMax: undefined,
                        notes: warmupNotes,
                        originalName: ex.originalName
                    };

                    const warmupSteps = [];
                    
                    if (ex.unilateral) {
                        warmupSteps.push(createStepDTO({ ...warmupEx, originalName: `${warmupEx.originalName} (Left)` }, childCounter++, globalOrder++));
                        if (ex.restBetweenSides > 0) warmupSteps.push(createRestDTO(ex.restBetweenSides, childCounter++, globalOrder++));
                        warmupSteps.push(createStepDTO({ ...warmupEx, originalName: `${warmupEx.originalName} (Right)` }, childCounter++, globalOrder++));
                    } else {
                        warmupSteps.push(createStepDTO(warmupEx, childCounter++, globalOrder++));
                    }
                    warmupSteps.push(createRestDTO(60, childCounter++, globalOrder++));

                    if (warmupIterations === 1 && !ex.unilateral) {
                        // Just push the direct steps if it's a single simple warmup
                        blockSteps.push(...warmupSteps);
                    } else {
                        // Group it!
                        blockSteps.push({
                            type: "RepeatGroupDTO",
                            stepOrder: globalOrder++,
                            childStepId: childCounter++,
                            stepType: STEP_TYPES[6],
                            numberOfIterations: warmupIterations,
                            workoutSteps: warmupSteps,
                            endCondition: { conditionTypeId: 7, conditionTypeKey: "iterations" },
                            smartRepeat: false,
                            skipLastRestStep: true
                        });
                    }
                }
            });

            // 2. Handle Main Sets
            if (isAsymmetric) {
                console.warn(`[PRO-STRICT] Optimizing asymmetric superset group "${group[0].supersetGroup}" (sets: ${setCounts.join(", ")})`);
                
                if (minSets > 1) {
                    const innerSteps = [];
                    group.forEach((ex) => processExercise(ex, innerSteps));
                    blockSteps.push({
                        type: "RepeatGroupDTO",
                        stepOrder: globalOrder++,
                        childStepId: childCounter++,
                        stepType: STEP_TYPES[6],
                        numberOfIterations: minSets,
                        workoutSteps: innerSteps,
                        endCondition: { conditionTypeId: 7, conditionTypeKey: "iterations" },
                        smartRepeat: false,
                        skipLastRestStep: true
                    });
                } else if (minSets === 1) {
                    group.forEach((ex) => processExercise(ex, blockSteps, 1));
                }

                for (let i = minSets + 1; i <= maxSets; i++) {
                    group.forEach((ex) => processExercise(ex, blockSteps, i));
                }
            } else {
                const sets = setCounts[0];
                if (sets === 1) {
                    group.forEach((ex) => processExercise(ex, blockSteps));
                } else {
                    const innerSteps = [];
                    group.forEach((ex) => processExercise(ex, innerSteps));

                    blockSteps.push({
                        type: "RepeatGroupDTO",
                        stepOrder: globalOrder++,
                        childStepId: childCounter++,
                        stepType: STEP_TYPES[6],
                        numberOfIterations: sets,
                        workoutSteps: innerSteps,
                        endCondition: { conditionTypeId: 7, conditionTypeKey: "iterations" },
                        smartRepeat: false,
                        skipLastRestStep: true
                    });
                }
            }

            return blockSteps;
        }).flat();

        return {
            workoutName: config.name,
            sportType: { sportTypeId: 5, sportTypeKey: "strength_training", displayOrder: 5 },
            workoutSegments: [
                {
                    segmentOrder: 1,
                    sportType: { sportTypeId: 5, sportTypeKey: "strength_training", displayOrder: 5 },
                    workoutSteps
                }
            ]
        };
    };

    window.createGarminWorkout = async (config) => {
        try {
            console.log(`[PRO - STRICT] Processing: ${config?.name || "Unnamed Workout"} `);

            const payload = await buildWorkoutPayload(config);
            const csrf = getCSRF();

            const res = await fetch("https://connect.garmin.com/gc-api/workout-service/workout", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-HTTP-Method-Override": "POST",
                    "connect-csrf-token": csrf
                },
                body: JSON.stringify(payload)
            });

            if (!res.ok) {
                throw new Error(`API FAIL: ${res.status} ${await res.text()} `);
            }

            const data = await res.json();
            console.log(`[PRO - STRICT] Success! Workout ID: ${data.workoutId} `);
            return data;
        } catch (e) {
            console.error(`[PRO - STRICT] Error: ${e.message} `);
            return { error: e.message };
        }
    };

    window.createGarminWorkouts = async (configs) => {
        if (!Array.isArray(configs)) {
            return [{ error: "STRICT FAIL: createGarminWorkouts expects an array of configs" }];
        }

        const results = [];
        for (const config of configs) {
            results.push(await window.createGarminWorkout(config));
        }
        return results;
    };

    window.GarminEngine = {
        fetchCatalog,
        buildWorkoutPayload,
        createStepDTO,
        createRestDTO,
        /**
         * Search exercises in the catalog by name or category.
         * Returns an array of strings in "CATEGORY -> EXERCISE_NAME" format.
         */
        searchExercises: async (query) => {
            const catalog = await fetchCatalog();
            const results = [];
            const upperQuery = query.toUpperCase();
            
            for (const [catName, catData] of Object.entries(catalog)) {
                if (catName.includes(upperQuery)) {
                    results.push(`CATEGORY: ${catName}`);
                }
                for (const exName of Object.keys(catData.exercises)) {
                    if (exName.includes(upperQuery)) {
                        results.push(`${catName} -> ${exName}`);
                    }
                }
            }
            return results;
        }
    };

    console.log("[PRO-STRICT] Final Architecture Loaded with Search Engine.");
})();