plugins { id("com.android.application") }

android {
    namespace = "com.ruple.probe"
    compileSdk = 35
    buildToolsVersion = "35.0.0"
    defaultConfig {
        applicationId = "com.ruple.probe"
        minSdk = 28
        targetSdk = 34
        versionCode = 10
        versionName = "0.5.2"
        buildConfigField("String", "NAVI_HELPER_VERSION", "\"3.0.5\"")
        buildConfigField("String", "VEHICLE_SDK_VERSION", "\"2.3.2\"")
        buildConfigField("String", "FUSED_LOCATION_SDK_VERSION", "\"1.1.3\"")
    }
    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("ai.pleos.playground:NaviHelper:3.0.5")
    implementation("ai.pleos.playground:Vehicle:2.3.2")
    implementation("ai.pleos.playground:FusedLocation:1.1.3")
}
