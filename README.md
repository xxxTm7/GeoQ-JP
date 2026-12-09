# GeoQ-JP

答えが日本の市区町村・都道府県・地名になる教養・雑学クイズ。サーバー不要の静的サイトで、GitHub Pages で公開する想定。

## 機能（現時点）
- 問題文をタイプライター風に1文字ずつ表示（問題文クリックで残りを一括表示）
- 4択で解答（選択肢の並びは毎回シャッフル）
- 全問を出し切るまで同じ問題は出ない、ランダム出題
- 正解数を出題ブロック内に表示し、`localStorage` に記録（「リセット」で正解数と地図の点灯を消去）
- 上空から日本を見下ろしたドット絵のデザイン。低解像度キャンバス（1ドット=3px）に描き、海の波・波打ち際・雲（西から東へ流れる）を毎秒6回だけ描き直す。動きを減らす設定（prefers-reduced-motion）のときやタブが非表示のときは止まる
- 正解した問題の都道府県が日本地図上で金色に点灯し、蓄積される（`localStorage` の `geoq-jp-lit`）
- 解答すると地図に照準が出たあと、解答地点（都道府県の中心）から引き出し線でつながった大きなウィンドウに詳しい解説と関連画像を表示。ウィンドウは地点を隠さない側（左右上下のうち一番広い場所）に置く（画像には撮影者・ライセンス・出典ページへのリンクを表示）。Enter で開く／次の問題へ進む
- 画面をスクロールせずに全体が見えるレイアウト（解説が長すぎる場合だけ、ウィンドウ内の本文がスクロールする）
- キーボードの 1〜4 で選択肢を選べる
- レトロ風のBGMと効果音（`sound.js`）。Web Audio API で波形から生成したオリジナル曲・音で、音源ファイルは使っていない。画面左上の「BGM」「SE」ボタンで ON/OFF、「音量」ボタンでBGMとSEの音量を別々に0〜10段階で調整（初期状態はBGM・SEともON〈実際に鳴るのは最初のクリック・タップ・キー入力のあと〉・音量5、設定は `localStorage` に保存）
- 各問題に難易度（Easy / Normal / Hard / Expert）があり、正解すると 50p / 100p / 150p / 300p のポイントを獲得。累計ポイントを正解数と並べて表示し、`localStorage` に記録
- 「成績」ボタンで正解率（正解数÷解答数）と「正解数/解答数」を表示（初期状態は折りたたみ）。記録のリセットは誤操作を防ぐため、この中の「リセット…」を押してから確認画面で「リセットする」を押したときだけ行う
- 選択肢と正解の地名にふりがな（ひらがなのルビ）を表示。読みは `readings.js` にまとめている

## 素材の出典とライセンス
- **日本地図**：[Natural Earth](https://www.naturalearthdata.com/) 1:10m Cultural Vectors「Admin 1 – States, Provinces」から都道府県境を抽出し、簡略化して SVG パスに変換したもの（`japan-map.js`）。表示時にドット絵へラスタライズしている。Natural Earth のデータはパブリックドメイン。奄美・沖縄は左上の枠内に移動して表示し、小笠原諸島・大東諸島などの遠隔の島は省略している。
- **周辺国の陸地**：Natural Earth「Admin 0 – Countries」から日本以外の陸地を切り出し（日本の周辺は 1:10m、その外側は 1:50m。どの画面サイズでも陸地が切れないよう東経60〜180度・南緯5〜北緯75度を収録）、日本地図と同じ投影で SVG パスにしたもの（`foreign-map.js`）。国境は描かず、背景の陸地として一色で表示している。
- **写真**：すべて [Wikimedia Commons](https://commons.wikimedia.org/) の画像を直接読み込んでいる（ファイルは同梱していない）。撮影者とライセンス（CC BY / CC BY-SA / CC0）は `data/questions.json` の `image` に記録し、画面にも表示している。
- **雲・波・地表の模様**：`pixel-earth.js` がノイズから自前で生成している（外部素材なし）。
- **フォント**：Google Fonts の DotGothic16（SIL Open Font License 1.1）。

## ファイル構成
```
index.html          画面
style.css           スタイル
pixel-earth.js      ドット絵の地図・海・雲の描画とアニメーション
prefectures.js      都道府県名（JISコード→名前）
japan-map.js        都道府県境の SVG パス（Natural Earth から生成）
foreign-map.js      周辺国の陸地の SVG パス（Natural Earth から生成）
readings.js         地名の読み（ふりがな）の辞書
sound.js            BGM・効果音（Web Audio API で生成）
app.js              出題・表示・記録・地図・ゲージのロジック
data/questions.json 問題データ
```

## 問題の追加方法
`data/questions.json` に次の形式で追記する。`choices` は不正解の選択肢3つ。`difficulty` は `easy` / `normal` / `hard` / `expert` のいずれか（省略すると normal）。`pref` は正解の地名が属する都道府県の JIS コード（1〜47。例：東京都=13）で、正解時に地図のそのマスが点灯する。山や川など複数の県にまたがるときは `[19, 22]` のように配列で書くと、すべての県が点灯し、照準・引き出し線も県の数だけ出る（3県以上は県名ラベルを1枚にまとめる）。省略すると地図は変化しない。`detail` と `image` は任意。画像はライセンスが明確なものだけを使い、`author`・`license`・`page` を必ず入れる。
```json
{
  "id": 9,
  "category": "地理",
  "difficulty": "normal",
  "question": "問題文",
  "answer": "正解",
  "pref": 13,
  "choices": ["不正解1", "不正解2", "不正解3"],
  "explanation": "短い解説（detail が無いときに表示）",
  "detail": ["詳しい解説の段落1", "段落2"],
  "image": {
    "src": "画像URL", "alt": "代替テキスト", "caption": "キャプション",
    "author": "撮影者", "license": "CC BY 4.0", "licenseUrl": "ライセンスURL",
    "page": "Wikimedia Commons のファイルページURL"
  }
}
```

新しい地名を `answer` や `choices` に使ったら、`readings.js` にその読みを追加する（未登録の地名はふりがな無しで表示される）。

## ローカルでの確認
`fetch` で JSON を読むため、`file://` で直接開くと読み込みに失敗する。HTTP サーバー経由で開く。
```
python3 -m http.server 8000
# http://localhost:8000/ を開く
```
