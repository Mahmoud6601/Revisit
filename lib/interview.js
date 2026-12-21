// Curated interview bank — real questions with model answers across tracks.
// Live generation via the user's AI key is a separate path (main.js).
const INTERVIEW_BANK = {
  Jenkins: [
    { q: 'What is the difference between a declarative and a scripted pipeline?', a: 'Declarative uses a structured `pipeline {}` block with stages/steps and is easier to read and validate; scripted uses Groovy code in a `node {}` block and is more flexible but harder to maintain. Prefer declarative for most teams.' },
    { q: 'What is a Jenkinsfile and where does it live?', a: 'A Jenkinsfile is pipeline-as-code, written in Groovy DSL, stored in the root of the source repo so the pipeline is versioned with the code it builds.' },
    { q: 'How do you handle secrets in Jenkins?', a: 'Use the Credentials store (or Vault) and reference them with credentials() / withCredentials in the pipeline — never hardcode secrets in the Jenkinsfile or logs.' },
    { q: 'What is an agent in Jenkins, and what does `agent any` mean?', a: 'An agent is a machine/node that runs pipeline steps. `agent any` means run on any available agent; you can pin a label, e.g. `agent { label "linux" }`.' },
    { q: 'How would you debug a failing pipeline stage?', a: 'Read the stage logs in Blue Ocean/console, reproduce the failing step locally or in a container, add `echo` / `sh "set -x"`, and check agent connectivity and workspace state.' },
    { q: 'What is the difference between freestyle jobs and pipelines?', a: 'Freestyle jobs are configured in the UI and hard to version; pipelines are code, reviewable, reusable (shared libraries) and the standard for CI/CD.' },
  ],
  Docker: [
    { q: 'What is the difference between an image and a container?', a: 'An image is a read-only template (layers); a container is a running instance of an image, with its own writable layer.' },
    { q: 'Why are multi-stage Docker builds useful?', a: 'You build in one stage (with compilers/SDKs) and copy only the artifact into a slim runtime stage — smaller, more secure images.' },
    { q: 'How do you keep secrets out of a Docker image?', a: 'Never COPY secrets or use ENV for them; use BuildKit secrets (--secret), multi-stage builds, and runtime env/secrets managers.' },
    { q: 'What does `docker compose` do?', a: 'It defines and runs multi-container apps from a YAML file (services, networks, volumes) with one command: `docker compose up`.' },
    { q: 'How do you debug a container that exits immediately?', a: 'Check `docker logs`, run it with an interactive shell overriding the entrypoint (`docker run -it --entrypoint sh image`), and inspect the exit code.' },
    { q: 'What is a Docker layer, and why does layer order matter?', a: 'Each Dockerfile instruction creates a cached layer. Put rarely-changing steps first so rebuilds reuse the cache and stay fast.' },
  ],
  Kubernetes: [
    { q: 'What is a Pod?', a: 'The smallest deployable unit in Kubernetes: one or more containers sharing network and storage, scheduled together on a node.' },
    { q: 'Deployment vs StatefulSet — when do you use each?', a: 'Deployment for stateless replicas; StatefulSet for stateful apps needing stable network identity and persistent storage per replica.' },
    { q: 'What does `kubectl rollout restart` do, and when is it safe?', a: 'It restarts all pods of a deployment (e.g. after a ConfigMap change). Safe when the app is stateless and readiness probes are set.' },
    { q: 'How do readiness and liveness probes differ?', a: 'Readiness: is the pod ready to receive traffic (remove from Service if not). Liveness: is the pod alive (restart it if not). Wrong liveness probes cause restart loops.' },
    { q: 'What is a Service, and what is an Ingress?', a: 'A Service gives pods a stable IP/DNS inside the cluster. An Ingress exposes HTTP(S) routes from outside the cluster to Services.' },
    { q: 'How do you troubleshoot a Pod stuck in CrashLoopBackOff?', a: '`kubectl logs --previous`, `kubectl describe pod`, check the entrypoint, env, image pull errors, resource limits and probe settings.' },
  ],
  Terraform: [
    { q: 'What is Terraform state, and why does it matter?', a: 'State maps your configuration to real resources. Lose it and Terraform cannot plan safely; keep it remote (e.g. S3 + DynamoDB lock) and never edit it by hand.' },
    { q: 'What does `terraform plan` vs `terraform apply` do?', a: 'Plan shows what will change without changing anything; apply executes the plan (after approval). Always review a plan before applying.' },
    { q: 'How do you handle secrets in Terraform?', a: 'Never commit them; use variables marked sensitive, Vault/SSM, and remote state encryption. `terraform.tfvars` with secrets stays out of git.' },
    { q: 'What is a Terraform module?', a: 'A reusable, versioned package of resources (e.g. a VPC module) with inputs and outputs, so teams share proven infrastructure instead of copy-pasting.' },
    { q: 'How do you recover from a failed apply?', a: 'Read the error, fix the config or the real-world drift, run `terraform plan` again to see the new diff, and apply. Use `terraform state` commands only as a last resort.' },
    { q: 'What is drift, and how do you detect it?', a: 'Drift is when real infrastructure differs from state/config (manual console changes). Detect it with `terraform plan` / `terraform refresh` and fix by re-applying or importing.' },
  ],
  Linux: [
    { q: 'How do you find which process is using a port?', a: '`ss -tulpn | grep :8080` or `lsof -i :8080`; then `ps` / `systemctl status` for the owning service.' },
    { q: 'What is the difference between `systemctl restart` and `reload`?', a: 'Restart stops and starts the service (brief downtime); reload asks the running process to re-read its config without stopping.' },
    { q: 'How do you check disk space and find what is filling a disk?', a: '`df -h` for filesystems, `du -sh /*` / `du -sh /var/*` to find the biggest directories, then clean logs or old files.' },
    { q: 'What does `chmod 640` mean?', a: 'Owner read+write (6), group read (4), others nothing (0). Least privilege for files like keys and configs.' },
    { q: 'How do you view live logs and follow them?', a: '`journalctl -u <service> -f` for systemd services, or `tail -f /var/log/app.log`.' },
    { q: 'What is a cron job, and how do you list them?', a: 'A scheduled task; list with `crontab -l`, edit with `crontab -e`, and always log output so failures are visible.' },
  ],
  Git: [
    { q: 'What is the difference between `git merge` and `git rebase`?', a: 'Merge keeps both histories and creates a merge commit; rebase replays your commits on top of the target for a linear history. Never rebase shared/pushed branches.' },
    { q: 'How do you undo a bad commit that is already pushed?', a: 'Use `git revert` (creates a new commit undoing it) — safe for shared history. `git reset --hard` + force-push rewrites history and breaks teammates.' },
    { q: 'What is a merge conflict, and how do you resolve one?', a: 'Two branches changed the same lines. Open the conflicted file, pick the correct lines, remove markers, `git add`, then commit/continue.' },
    { q: 'What does `git stash` do?', a: 'Temporarily shelves uncommitted changes so you can switch branches cleanly, then `git stash pop` brings them back.' },
    { q: 'What is the difference between `git fetch` and `git pull`?', a: 'Fetch downloads remote changes without touching your work; pull = fetch + merge (or rebase) into your current branch.' },
    { q: 'How do you find which commit introduced a bug?', a: '`git bisect` — binary-search history by marking commits good/bad until it pinpoints the first bad commit.' },
  ],
  'Backend / SQL': [
    { q: 'How do database indexes speed up reads and what do they cost?', a: 'B-tree indexes let queries jump directly to matching rows in O(log N) instead of full table scans, at the cost of extra disk space and slower INSERT/UPDATE/DELETE maintenance.' },
    { q: 'What is the N+1 query problem and how do you fix it?', a: 'Fetching N parent rows then running N extra queries for child rows. Fix via JOINs, `WHERE id IN (...)` batch loading, or eager loading.' },
    { q: 'When should a REST API return HTTP 400 vs 401 vs 403 vs 422?', a: '400 malformed syntax, 401 unauthenticated, 403 authenticated but unauthorized, 422 valid syntax with domain validation errors.' },
    { q: 'Why use database transactions and what does ACID mean?', a: 'Atomicity, Consistency, Isolation, Durability ensure multi-step writes either all succeed or all roll back cleanly under concurrency or crashes.' },
  ],
  'Cloud / AWS': [
    { q: 'Security Group vs Network ACL in AWS VPC?', a: 'Security Groups are stateful instance/ENI-level allow rules; NACLs are stateless subnet-level allow/deny rules.' },
    { q: 'Why prefer IAM Roles over long-lived IAM Access Keys?', a: 'Roles issue short-lived temporary STS credentials that rotate automatically and avoid static secrets on servers or developer machines.' },
    { q: 'How do S3 Pre-Signed URLs work safely?', a: 'Your backend signs a time-limited URL granting temporary PUT/GET permission to one object without exposing AWS credentials to the browser.' },
  ],
  'Frontend / React': [
    { q: 'Why does React need stable `key` props in lists?', a: 'Keys identify items across renders so React reconciles DOM nodes accurately without losing state or re-creating elements.' },
    { q: 'What causes layout shift (CLS) and how do you prevent it?', a: 'Unsized images/media or injected banners shifting content after load. Reserve explicit width/height or aspect-ratio before data arrives.' },
    { q: 'Debouncing vs Throttling in input handlers?', a: 'Debounce waits until typing pauses for N ms (search inputs); throttle runs at most once per interval N ms (scroll/resize telemetry).' },
  ],
  'AI Engineering / RAG': [
    { q: 'Why combine keyword search (BM25/FTS5) with vector retrieval in RAG?', a: 'Exact identifiers (error codes, CLI flags, symbols) are captured cleanly by lexical search, while semantic phrasing is captured by embeddings.' },
    { q: 'How do you reduce hallucinations in course Q&A systems?', a: 'Ground prompts strictly in retrieved snippets, instruct inline numbered citations `[1]`, and show source timestamps so users can verify directly.' },
    { q: 'What is Map-Reduce summarization for long transcripts?', a: 'Split transcripts into overlapping chunks, extract partial bullet takeaways per chunk (Map), then synthesize a single concise summary (Reduce).' },
  ],
};
const BANK_TOPICS = Object.keys(INTERVIEW_BANK);
module.exports = { INTERVIEW_BANK, BANK_TOPICS };
