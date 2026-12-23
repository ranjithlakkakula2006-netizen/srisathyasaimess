plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.srisathyasaimess.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.srisathyasaimess.app"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"

        // Sri Sathya Sai Mess live HTTPS website URL (change to "https://srisathyasaimess.com" for production domain)
        buildConfigField(
            "String",
            "WEBSITE_URL",
            "\"https://ais-pre-nhcxom6l5trpu7ab7wdzar-374489365300.asia-northeast1.run.app\""
        )
        // Optional Vercel deployment hostname (e.g. "your-app.vercel.app") — added to trustedHosts when non-empty
        buildConfigField(
            "String",
            "VERCEL_HOST",
            "\"\""
        )
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        buildConfig = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("com.google.android.gms:play-services-location:21.3.0")
}
