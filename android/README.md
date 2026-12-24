# Cotéo pour Android

Appli native légère : elle embarque les pages web du dépôt et leur donne accès à la caméra, aux fichiers, au partage et au bouton retour. Android 7 ou plus récent. La base de cartes et de prix est rafraîchie depuis GitHub au plus une fois par jour (visible au lancement suivant).

## Compiler

Avec Android Studio : ouvrir le dossier `android`, puis Build > Generate Signed APK. En ligne de commande : `gradle assembleRelease`.
Augmenter `versionCode` et `versionName` dans `app/build.gradle` à chaque nouvelle version.

## Signature

Placer `coteo.jks` et `signature.properties` dans ce dossier. **Ne jamais les mettre sur GitHub** (ils sont dans `.gitignore`). Sans eux, une nouvelle version ne peut pas remplacer celle déjà installée sans perdre les collections.
