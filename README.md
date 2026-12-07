# GitHub Pages + Firebase
公開用リポジトリの Settings → Pages → Source を GitHub Actions に設定。
Firebase Web SDK の公開設定を public/firebase-config.js に入力する（管理者秘密鍵やパスワードは禁止）。
Firebase Authentication のメール/パスワード認証を有効にし、GitHub Pages のホスト名を承認済みドメインに追加する。
Firestore は新規学習記録用の users/{uid}/progress_v2/{questionId} を利用する。firestore.rules は新規プロジェクト向け。既存プロジェクトを再利用する場合は、旧ルールを削除せず progress_v2 の match を追加する。
旧端末・旧Firestoreの学習履歴は移行しない。新しいサイトで学習を開始する。
問題集は公開、学習履歴だけは本人の認証が必要。Cloudflare 不要。
