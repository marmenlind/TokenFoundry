import org.jetbrains.kotlin.gradle.ExperimentalWasmDsl

plugins {
    kotlin("multiplatform")
    kotlin("plugin.serialization")
}

kotlin {
    jvm("desktop")
    @OptIn(ExperimentalWasmDsl::class)
    wasmJs {
        browser {
            testTask {
                useKarma {
                    useChromeHeadless()
                    useConfigDirectory(rootProject.file("app/karma.config.d"))
                }
            }
        }
    }
    sourceSets {
        commonMain {
            kotlin.srcDir(layout.buildDirectory.dir("generated/examples"))
            dependencies {
                implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.13.0")
                implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.11.0")
            }
        }
        commonTest.dependencies {
            implementation(kotlin("test"))
            implementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.11.0")
        }
    }
}

val generateExamples by tasks.registering(Exec::class) {
    workingDir(rootDir)
    commandLine("node", "scripts/generate-examples.mjs")
    inputs.files(fileTree(rootProject.file("../examples")) { include("*.tokens.json") })
    inputs.file(rootProject.file("scripts/generate-examples.mjs"))
    outputs.file(layout.buildDirectory.file("generated/examples/com/lindstruct/foundry/model/ProjectExample.kt"))
}

tasks.matching { it.name.startsWith("compileKotlin") }.configureEach {
    dependsOn(generateExamples)
}
