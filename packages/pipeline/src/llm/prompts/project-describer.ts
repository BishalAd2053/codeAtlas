// project-describer prompt (spec §5.4).
export function projectDescriberPrompt(readmeHead: string, manifestName: string, manifestContent: string): string {
  return `Given this README excerpt and package manifest, return ONLY:
{"name":"<from manifest, else dir name>","description":"<1–2 plain sentences,
no marketing fluff>","frameworks":["<only frameworks clearly evidenced by
dependencies>"]}

README (first 3000 chars):
${readmeHead}

Manifest (${manifestName}):
${manifestContent}`;
}
