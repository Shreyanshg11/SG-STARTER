import type { DetectionResult, FrameworkDetector, StartCommand } from "../../../shared/types";
import { hasEntry } from "../contextBuilder";
import { Evidence } from "../evidence";
import { simpleResult } from "./common";

const WIN = process.platform === "win32";
/** Maven artifacts are spring-boot-*, Gradle plugin ids are org.springframework.boot. */
export const SPRING_BOOT = /spring-boot|org\.springframework\.boot/i;

/** The Maven or Gradle build file text, and which tool it belongs to. */
export function jvmBuild(ctx: { entries: string[]; readText(p: string): string | null }): { tool: "maven" | "gradle"; file: string; text: string } | null {
  for (const [tool, file] of [["maven", "pom.xml"], ["gradle", "build.gradle"], ["gradle", "build.gradle.kts"]] as const) {
    if (ctx.entries.includes(file)) return { tool, file, text: ctx.readText(file) ?? "" };
  }
  return null;
}

export const wrapperOrTool = (tool: "maven" | "gradle", has: (n: string) => boolean): string =>
  tool === "maven" ? (has("mvnw") ? (WIN ? "mvnw.cmd" : "./mvnw") : "mvn") : has("gradlew") ? (WIN ? "gradlew.bat" : "./gradlew") : "gradle";

export const springBootDetector: FrameworkDetector = {
  id: "spring-boot",
  displayName: "Spring Boot",
  priority: 8,
  detect(ctx): DetectionResult | null {
    const build = jvmBuild(ctx);
    if (!build || !SPRING_BOOT.test(build.text)) return null;
    const command = wrapperOrTool(build.tool, (n) => hasEntry(ctx, n));
    const wrapper = command !== "mvn" && command !== "gradle";
    const ev = new Evidence()
      .add(`Spring Boot is referenced in ${build.file}`, 60)
      .addIf(wrapper, `${build.tool === "maven" ? "mvnw" : "gradlew"} wrapper is present`, 10)
      .addIf(/spring-boot-starter-web/i.test(build.text), "spring-boot-starter-web (web server) is used", 10);
    const start: StartCommand[] = [
      { id: "spring-run", label: build.tool === "maven" ? "mvn spring-boot:run" : "gradle bootRun", command, args: build.tool === "maven" ? ["spring-boot:run"] : ["bootRun"] },
    ];
    return simpleResult({
      id: "spring-boot", displayName: build.tool === "maven" ? "Spring Boot (Maven)" : "Spring Boot (Gradle)", tier: "tier1", ecosystem: "jvm",
      evidence: ev, ports: [8080], install: [], start,
      warnings: ["Dependencies are downloaded by the build tool when the project starts."],
    });
  },
};
