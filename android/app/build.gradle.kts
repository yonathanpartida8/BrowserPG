plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.moka.browser"
    compileSdk = 34

    defaultConfig {
        applicationId = "app.moka.browser"
        minSdk = 24
        targetSdk = 34
        versionCode = (System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 1)
        versionName = "1.2.0"
    }

    // Firma estable para poder actualizar la app sin desinstalar.
    // Para publicar en Play Store, sustitúyela por una clave guardada en secretos.
    signingConfigs {
        create("moka") {
            storeFile = file("moka.keystore")
            storePassword = "mokamoka"
            keyAlias = "moka"
            keyPassword = "mokamoka"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("moka")
        }
        debug {
            signingConfig = signingConfigs.getByName("moka")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }

    // La interfaz de Moka (HTML/CSS/JS de la raíz del repositorio) se empaqueta como assets.
    sourceSets {
        getByName("main") {
            assets.srcDir(layout.buildDirectory.dir("generated/webassets"))
        }
    }
}

val copyWeb by tasks.registering(Sync::class) {
    from(rootProject.projectDir.parentFile) {
        include("index.html", "manifest.json", "css/**", "js/**", "fonts/**", "icons/**")
    }
    into(layout.buildDirectory.dir("generated/webassets/www"))
}
tasks.named("preBuild") { dependsOn(copyWeb) }

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-ktx:1.9.1")
    implementation("androidx.webkit:webkit:1.11.0")
}
