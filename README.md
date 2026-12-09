# GeoQ-JP

答えが日本の市区町村・都道府県・地名になる教養・雑学クイズ。サーバー不要の静的サイトで、GitHub Pages で公開する想定。

## 機能（現時点）
- 問題文をタイプライター風に1文字ずつ表示（問題文クリックで残りを一括表示）
- 4択で解答（選択肢の並びは毎回シャッフル）
- 全問を出し切るまで同じ問題は出ない、ランダム出題
- 正解数・解答数を `localStorage` に記録（「記録をリセット」で消去）

## ファイル構成
```
index.html          画面
style.css           最低限のスタイル（デザインは後で差し替え）
app.js              出題・表示・記録のロジック
data/questions.json 問題データ
```

## 問題の追加方法
`data/questions.json` に次の形式で追記する。`choices` は不正解の選択肢3つ。
```json
{
  "id": 9,
  "category": "地理",
  "question": "問題文",
  "answer": "正解",
  "choices": ["不正解1", "不正解2", "不正解3"],
  "explanation": "解説（任意）"
}
```

## ローカルでの確認
`fetch` で JSON を読むため、`file://` で直接開くと読み込みに失敗する。HTTP サーバー経由で開く。
```
python3 -m http.server 8000
# http://localhost:8000/ を開く
```
