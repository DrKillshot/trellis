import { homedir } from "node:os"
import { join } from "node:path"

let home = process.env.TRELLIS_HOME || join(homedir(), ".trellis")

export const setHome = (p: string) => {
  home = p
}
export const trellisHome = () => home
export const projectDir = (projectId: string) => join(home, "projects", projectId)
export const sessionDir = (projectId: string, sessionId: string) => join(projectDir(projectId), "sessions", sessionId)
export const claudeProjectsDir = () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects")
