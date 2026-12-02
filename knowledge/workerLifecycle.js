
export function createWorkerLifecycle() {

  let stopping = false;

  const active = new Set();

  return {

    run(work, skipped = false) {

      if (stopping) {
        return Promise.resolve(skipped);
      }

      const task =
        Promise.resolve().then(work);

      active.add(task);

      task.then(
        () => active.delete(task),
        () => active.delete(task)
      );

      return task;
    },

    async drain(timeoutMs = 8000) {

      stopping = true;

      let timer;

      try {

        return await Promise.race([

          Promise.allSettled(
            [...active]
          ).then(() => true),

          new Promise(resolve => {

            timer = setTimeout(
              () => resolve(false),
              timeoutMs
            );

          })
        ]);

      } finally {

        clearTimeout(timer);
      }
    }
  };
}

export const workerLifecycle =
  createWorkerLifecycle();
