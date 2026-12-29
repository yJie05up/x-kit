function createQueue(Core) {
  'use strict';
  const abortError = () => Core.fail('CANCELLED', '已取消');
  const sleep = (ms, signal) => new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    const abort = () => { clearTimeout(timer); reject(abortError()); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
  class Queue {
    constructor({ concurrency = 2, retries = 1, retryDelay = 600, onChange = () => {} } = {}) {
      this.concurrency = Math.max(1, Math.min(4, Number(concurrency) || 2));
      this.retries = retries; this.retryDelay = retryDelay; this.onChange = onChange;
      this.jobs = []; this.active = 0;
    }
    add({ key, name, run, onSuccess, meta }) {
      const prior = this.jobs.find(j => j.key === key && ['waiting', 'running', 'retrying'].includes(j.state));
      if (prior) return prior;
      const job = { key, name, run, onSuccess, meta, state: 'waiting', attempts: 0, controller: new AbortController(), progress: 0 };
      job.done = new Promise(resolve => { job.settle = resolve; });
      this.jobs.push(job); this.trim(); this.emit(); this.pump(); return job;
    }
    trim() {
      if (this.jobs.length <= 150) return;
      const active = this.jobs.filter(j => ['waiting', 'running', 'retrying'].includes(j.state));
      const keep = Math.max(0, 150 - active.length);
      const settled = keep ? this.jobs.filter(j => !active.includes(j)).slice(-keep) : [];
      this.jobs = [...settled, ...active];
    }
    emit() { try { this.onChange(this.jobs); } catch (_) { /* UI must not block task finalization */ } }
    pump() {
      while (this.active < this.concurrency) {
        const job = this.jobs.find(j => j.state === 'waiting');
        if (!job) break;
        this.active++; job.state = 'running'; this.emit(); void this.execute(job);
      }
    }
    async execute(job) {
      try {
        for (;;) {
          try {
            if (job.controller.signal.aborted) throw abortError();
            job.attempts++; job.state = 'running'; this.emit();
            let lastEmitAt = 0;
            let lastPct = -1;
            const value = await job.run(job.controller.signal, progress => {
              job.progress = progress;
              const now = Date.now();
              const pct = Math.floor(Number(progress));
              if (now - lastEmitAt >= 125 || (Number.isFinite(pct) && Math.abs(pct - lastPct) >= 1)) {
                lastEmitAt = now;
                lastPct = Number.isFinite(pct) ? pct : lastPct;
                this.emit();
              }
            });
            if (job.controller.signal.aborted) throw abortError();
            job.value = value; job.state = 'succeeded'; job.progress = 100;
            if (job.onSuccess) {
              try { await job.onSuccess(value); } catch (_) { job.warning = '文件已完成，下载记录保存失败'; }
            }
            break;
          } catch (error) {
            job.error = error;
            if (job.controller.signal.aborted || error.code === 'CANCELLED') { job.state = 'cancelled'; break; }
            const retryable = error.retryable === true;
            if (!retryable || job.attempts > this.retries) { job.state = 'failed'; break; }
            job.state = 'retrying'; this.emit();
            await sleep(this.retryDelay * job.attempts, job.controller.signal);
          }
        }
      } catch (error) { job.error = error; job.state = job.controller.signal.aborted ? 'cancelled' : 'failed'; }
      finally { this.active--; job.settle(job); this.emit(); this.pump(); }
    }
    cancel(job) {
      if (!job || !['waiting', 'running', 'retrying'].includes(job.state)) return;
      job.controller.abort();
      if (job.state === 'waiting') { job.state = 'cancelled'; job.settle(job); }
      this.emit(); this.pump();
    }
    cancelAll() { for (const job of [...this.jobs]) this.cancel(job); }
    remove(job) {
      if (!job || ['waiting', 'running', 'retrying'].includes(job.state)) return false;
      const idx = this.jobs.indexOf(job);
      if (idx === -1) return false;
      this.jobs.splice(idx, 1);
      this.emit();
      return true;
    }
    retry(job) {
      if (!job || (job.state !== 'failed' && job.state !== 'cancelled')) return null;
      const idx = this.jobs.indexOf(job);
      if (idx !== -1) this.jobs.splice(idx, 1);
      return this.add({ key: job.key, name: job.name, run: job.run, onSuccess: job.onSuccess, meta: job.meta });
    }
    clearSettled() {
      const before = this.jobs.length;
      this.jobs = this.jobs.filter(j => ['waiting', 'running', 'retrying'].includes(j.state));
      const removed = before - this.jobs.length;
      if (removed > 0) this.emit();
      return removed;
    }
    retryFailed() {
      return this.jobs.filter(j => j.state === 'failed').map(j => this.add({ key: j.key, name: j.name, run: j.run, onSuccess: j.onSuccess, meta: j.meta }));
    }
  }
  return { Queue, abortError, sleep };
}
module.exports = createQueue;
