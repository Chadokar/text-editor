// Waits for a running app, then exports a sample document to prove that the whole stack works.
const origin = `http://localhost:${process.env.PORT ?? 3000}`;
const deadline = Date.now() + 10 * 60_000;
const pause = () => new Promise((resolve) => setTimeout(resolve, 1000));

async function request(path, options) {
  const response = await fetch(origin + path, options);
  if (!response.ok) throw new Error(`${path} returned ${response.status}.`);
  return response;
}

while (
  !(await request('/api/health').then(
    () => true,
    () => false,
  ))
) {
  if (Date.now() > deadline) throw new Error('The app did not start.');
  await pause();
}
const [document] = await (await request('/api/documents')).json();
let job = await (await request(`/api/documents/${document.id}/exports`, { method: 'POST' })).json();
while (job.status === 'queued' || job.status === 'running') {
  if (Date.now() > deadline) throw new Error('The export did not finish.');
  await pause();
  job = await (await request(`/api/exports/${job.id}`)).json();
}
if (job.status !== 'done') throw new Error(`Export failed: ${job.error}`);
const pdf = Buffer.from(await (await request(`/api/exports/${job.id}/download`)).arrayBuffer());
if (!pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('The export is not a PDF.');
console.log(`"${document.title}" exported: ${pdf.length} bytes.`);
