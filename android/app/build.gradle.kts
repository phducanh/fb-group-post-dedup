import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val repoRoot = rootProject.projectDir.parentFile
val webAssetsDir = layout.buildDirectory.dir("generated/webAssets")

// Một nguồn duy nhất với app macOS: desktop/scripts/stage.js chép các file extension dùng chung vào
// desktop/ext (theo desktop/ext-files.js); sau đó ext + giao diện (desktop/ui) + cầu nối Android
// được gom vào assets/web/.
val stageDesktopExt by tasks.registering(Exec::class) {
    workingDir = File(repoRoot, "desktop")
    commandLine("node", "scripts/stage.js")
    inputs.file(File(repoRoot, "desktop/ext-files.js"))
    outputs.dir(File(repoRoot, "desktop/ext"))
}

val stageWebAssets by tasks.registering(Sync::class) {
    dependsOn(stageDesktopExt)
    into(webAssetsDir)
    from(File(repoRoot, "desktop/ext")) { into("web/ext") }
    from(File(repoRoot, "desktop/ui")) { into("web/ui") }
    // Săn robo: danh mục/định giá (giao diện nạp ../yahoo/) và bộ quét chạy trong engine (engine-services.js).
    from(File(repoRoot, "desktop/yahoo")) { into("web/yahoo") }
    from(File(repoRoot, "desktop/lib")) {
        include("yahoo-scanner.js", "yahoo-parse.js", "shop-sources.js", "shop-parse.js", "item-reader.js", "item-parse.js")
        into("web/lib")
    }
    from(File(repoRoot, "desktop/lib/renderer-chrome.js")) { into("web/android") }
    from(File(repoRoot, "desktop/lib/chrome-shim.js")) { into("web/android") }
    from("src/main/web") { into("web") }
}

// srcDir(provider) bên dưới không kéo theo task này, thiếu dòng này APK đóng gói giao diện cũ còn trong build/.
tasks.named("preBuild") { dependsOn(stageWebAssets) }

android {
    namespace = "vn.daugia.tracker"
    compileSdk = 36

    defaultConfig {
        applicationId = "vn.daugia.tracker"
        minSdk = 26
        targetSdk = 35
        versionCode = 3
        versionName = "1.2.0"
    }

    // Bản phát hành để cài thẳng lên điện thoại của mình: ký bằng keystore trong biến môi trường DAUGIA_KEYSTORE
    // (kèm DAUGIA_KEYSTORE_PASSWORD, DAUGIA_KEY_ALIAS, DAUGIA_KEY_PASSWORD); không có thì dùng keystore debug của Android SDK.
    signingConfigs {
        create("personal") {
            val customKeystore = System.getenv("DAUGIA_KEYSTORE")
            if (customKeystore != null) {
                storeFile = file(customKeystore)
                storePassword = System.getenv("DAUGIA_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("DAUGIA_KEY_ALIAS")
                keyPassword = System.getenv("DAUGIA_KEY_PASSWORD")
            } else {
                storeFile = File(System.getProperty("user.home"), ".android/debug.keystore")
                storePassword = "android"
                keyAlias = "androiddebugkey"
                keyPassword = "android"
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("personal")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // Truyền theo task để mọi bước đọc assets (merge, lint…) tự phụ thuộc vào stageWebAssets.
    sourceSets["main"].assets.srcDir(stageWebAssets.map { it.destinationDir })
}

kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
}

dependencies {
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("androidx.webkit:webkit:1.14.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
