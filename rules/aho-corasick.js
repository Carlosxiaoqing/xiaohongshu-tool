// AC 自动机：一次扫描文本即可找出所有词条的全部出现位置，
// 词库再大（几千上万词），检测耗时也基本只跟文本长度有关。

export class AhoCorasick {
  constructor(words) {
    // 节点：{ next: Map<char, nodeIndex>, fail: nodeIndex, out: wordIndex[] }
    this.nodes = [{ next: new Map(), fail: 0, out: [] }];
    this.words = words;
    words.forEach((w, idx) => this.#insert(w, idx));
    this.#build();
  }

  #insert(word, idx) {
    if (!word) return;
    let cur = 0;
    for (let i = 0; i < word.length; i++) {
      const ch = word[i];
      let nxt = this.nodes[cur].next.get(ch);
      if (nxt === undefined) {
        nxt = this.nodes.length;
        this.nodes.push({ next: new Map(), fail: 0, out: [] });
        this.nodes[cur].next.set(ch, nxt);
      }
      cur = nxt;
    }
    this.nodes[cur].out.push(idx);
  }

  #build() {
    const queue = [];
    for (const child of this.nodes[0].next.values()) {
      this.nodes[child].fail = 0;
      queue.push(child);
    }
    while (queue.length) {
      const u = queue.shift();
      for (const [ch, v] of this.nodes[u].next) {
        let f = this.nodes[u].fail;
        while (f !== 0 && !this.nodes[f].next.has(ch)) f = this.nodes[f].fail;
        const target = this.nodes[f].next.get(ch);
        this.nodes[v].fail = target !== undefined && target !== v ? target : 0;
        this.nodes[v].out = this.nodes[v].out.concat(this.nodes[this.nodes[v].fail].out);
        queue.push(v);
      }
    }
  }

  // 返回 [{ wordIndex, start, end }]，end 不含
  search(text) {
    const results = [];
    let cur = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      while (cur !== 0 && !this.nodes[cur].next.has(ch)) cur = this.nodes[cur].fail;
      cur = this.nodes[cur].next.get(ch) ?? 0;
      for (const idx of this.nodes[cur].out) {
        results.push({ wordIndex: idx, start: i + 1 - this.words[idx].length, end: i + 1 });
      }
    }
    return results;
  }
}
