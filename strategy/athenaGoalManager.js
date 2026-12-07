import { firestore } from "../firebase.js";

const db = firestore;

export async function createGoal(goalText) {

  if (!goalText) return null;

  const goal = {
    goal: goalText,
    priority: Math.random(),
    createdAt: new Date(),
    status: "active"
  };

  const res = await db.collection("athena_goals").add(goal);

  return res.id;
}

export async function getActiveGoals() {

  const snapshot = await db
    .collection("athena_goals")
    .where("status", "==", "active")
    .get();

  const goals = [];

  snapshot.forEach(doc => {
    goals.push({
      id: doc.id,
      ...doc.data()
    });
  });

  return goals;
}

export async function completeGoal(goalId) {

  if (!goalId) return;

  const ref = db.collection("athena_goals").doc(goalId);
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data().taskOwnerDiscordId) return;
    tx.update(ref, { status: "completed", completedAt: new Date() });
  });
}


// Personal task records deliberately use separate statuses from legacy goals.
const TASK_KIND = "personal_task_v1";
const taskCollection = () => db.collection("athena_goals");
const validTaskId = id => /^task_\d{17,20}$/.test(id);
const validOwner = id => typeof id === "string" && /^\d{17,20}$/.test(id);
const ownsTask = (data, owner) => data?.kind === TASK_KIND &&
  data.taskOwnerDiscordId === owner;

function taskSummary(id, task) {
  const steps = task.steps.map((step, i) =>
    `${step.done ? "[x]" : "[ ]"} ${i + 1}. ${step.text}`
  );
  return [`Task: ${id}`, `Objective: ${task.goal}`, `Status: ${task.status.replace("task_", "")}`,
    ...steps].join("\n");
}

export async function handlePersonalTaskCommand({ owner, messageId, input, plan }) {
  if (!validOwner(owner)) throw new Error("Invalid task owner");
  const command = input.trim();
  const match = /^!task(?:\s+(\S+)(?:\s+([\s\S]*))?)?$/i.exec(command);
  const action = match?.[1]?.toLowerCase() || "help";
  const args = (match?.[2] || "").trim();
  const unavailable = "Task not found or not owned by this account.";
  const usage = "!task plan <objective>\n!task list\n!task show <task ID>\n!task done <task ID> <step number>\n!task cancel <task ID>";

  if (action === "plan") {
    if (!args || args.length > 400) return "Provide an objective of 1–400 characters.";
    if (!validOwner(messageId)) throw new Error("Invalid message ID");
    const id = `task_${messageId}`;
    const ref = taskCollection().doc(id);
    const existing = await ref.get();
    if (existing.exists) return ownsTask(existing.data(), owner)
      ? taskSummary(id, existing.data()) : unavailable;

    const proposed = await plan(args);
    if (!Array.isArray(proposed) || proposed.length < 2 || proposed.length > 6 ||
        proposed.some(step => typeof step !== "string" || !step.trim() || step.trim().length > 180)) {
      return "A valid plan could not be generated. No task was saved.";
    }
    const texts = proposed.map(step => step.trim());
    if (new Set(texts.map(step => step.toLowerCase())).size !== texts.length) {
      return "The plan contained duplicate steps. No task was saved.";
    }
    const task = {
      kind: TASK_KIND,
      taskOwnerDiscordId: owner,
      goal: args,
      steps: texts.map(text => ({ text, done: false })),
      status: "task_active",
      createdAt: new Date(),
      updatedAt: new Date()
    };
    return db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (snap.exists) return ownsTask(snap.data(), owner)
        ? taskSummary(id, snap.data()) : unavailable;
      tx.create(ref, task);
      return taskSummary(id, task);
    });
  }

  if (action === "list" && !args) {
    const snap = await taskCollection().where("taskOwnerDiscordId", "==", owner).limit(10).get();
    const tasks = snap.docs.filter(doc => ownsTask(doc.data(), owner));
    return tasks.length ? tasks.map(doc => {
      const task = doc.data();
      const done = task.steps.filter(step => step.done).length;
      return `${doc.id}: ${task.status.replace("task_", "")} (${done}/${task.steps.length}) — ${task.goal.slice(0, 65)}`;
    }).join("\n") + "\nShowing up to 10 tasks." : "No personal tasks found.";
  }

  const parts = args.split(/\s+/);
  const id = parts[0];
  if (!["show", "done", "cancel"].includes(action) || !validTaskId(id) ||
      parts.length !== (action === "done" ? 2 : 1)) return usage;
  const ref = taskCollection().doc(id);
  if (action === "show") {
    const snap = await ref.get();
    return ownsTask(snap.data(), owner) ? taskSummary(id, snap.data()) : unavailable;
  }
  const number = action === "done" && /^\d{1,2}$/.test(parts[1]) ? Number(parts[1]) : 0;
  if (action === "done" && number < 1) return "Provide a valid step number.";

  return db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const task = snap.data();
    if (!ownsTask(task, owner)) return unavailable;
    if (task.status !== "task_active") return taskSummary(id, task);
    if (action === "cancel") {
      const update = { status: "task_cancelled", updatedAt: new Date() };
      tx.update(ref, update);
      return taskSummary(id, { ...task, ...update });
    }
    if (number > task.steps.length) return "Step number is outside this plan.";
    if (task.steps[number - 1].done) return taskSummary(id, task);
    const steps = task.steps.map((step, i) => i === number - 1 ? { ...step, done: true } : step);
    const update = { steps, updatedAt: new Date(),
      status: steps.every(step => step.done) ? "task_completed" : "task_active" };
    tx.update(ref, update);
    return taskSummary(id, { ...task, ...update });
  });
}
