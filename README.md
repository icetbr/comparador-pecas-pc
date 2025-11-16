# comparador-pecas-pc

Código gerado por chatGPT pago. Não me importei em reduzir duplicação. Tem muita coisa p/ melhorar.

Primeira execução faz scraping do site e salva no disco. Próximas pega do disco. Para controlar isso:

```js
const useDiskCache = { passmark: true, promotech: true }
```

```bash
npm install
node compareCpus.js
# output: merged_cpu_prices.csv
```

[Contributing](https://github.com/icetbr/my-projects/blob/main/CONTRIBUTING.md)\
[License (MIT)](https://choosealicense.com/licenses/mit/)
