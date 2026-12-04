document.addEventListener("DOMContentLoaded", () => {
  const filterInput = document.getElementById("filter")
  if (!filterInput) return

  const searchStatus = document.getElementById('search-status')
  const catalogFilter = document.getElementById('catalog-filter')
  const highlights = []

  // Collect all result cards on this page
  const elements = Array.prototype.slice.call(
    document.querySelectorAll(".element[data-uri]")
  )
  // Map url -> DOM element for quick lookup
  const elementByUri = new Map()
  elements.forEach(element => {
    const url = element.getAttribute("data-uri")
    if (url) {
      elementByUri.set(url, element)
    }
  })

  const catalogMemberships = new Map()
  if (catalogFilter) {
    for (const element of elements) {
      catalogMemberships.set(element.dataset.uri, JSON.parse(element.dataset.catalogUris || '[]'))
    }
  }
  const matchesCatalog = (uri) => !catalogFilter?.value || catalogMemberships.get(uri)?.includes(catalogFilter.value)

  let miniSearch = null
  let indexReady = false
  let docs = []
  let textFields = []

  // Load index.json from the same directory as this page
  fetch("index.json")
    .then((response) => {
      if (!response.ok) {
        throw new Error("index.json not found for this page")
      }
      return response.json()
    })
    .then((data) => {
      // base fields we always want to index
      const baseFields = ['uri', 'uri_path', 'attributeUri']

      // Collect all keys starting with text_ or title_ across ALL items
      const dynamicFieldSet = new Set()

      data.forEach((item) => {
        Object.keys(item).forEach(key => {
          if (/^(text_|title_)/.test(key)) {
            dynamicFieldSet.add(key)
          }
        })
      })

      textFields = ['comment', ...dynamicFieldSet]
      const allFields = baseFields.concat(textFields)

      miniSearch = new MiniSearch({
        fields: allFields,
        storeFields: ["uri"],
        idField: "uri"
      })

      const baseUrl = document.querySelector('.navbar-brand')?.href
      const getPageUrl = (path) => path && baseUrl ? new URL(path, baseUrl).href : ''

      docs = data
        .filter((item) => item.uri && elementByUri.has(item.uri))
        .map((item) => {
          const doc = { uri: item.uri || "" }

          allFields.forEach((field) => {
            // Fall back to empty string if missing / null
            doc[field] = item[field] || ""
          })

          doc.uri_path = item.uri_path || item.path || ''
          const attribute = item.type === 'question' ? item.attribute : null
          doc.attributeUri = attribute?.uri || ''
          doc.pageUrl = getPageUrl(item.url)
          doc.attributeUrl = getPageUrl(attribute?.url)
          return doc
        })

      miniSearch.addAll(docs)
      indexReady = true
      handleInput()
    })
    .catch((err) => {
      setSearchStatus('Search unavailable.')
      console.error("MiniSearch: could not load or build index.json", err)
    })

  const setSearchStatus = (message) => {
    if (searchStatus && searchStatus.textContent !== message) {
      searchStatus.textContent = message
      searchStatus.classList.toggle('mb-3', Boolean(message))
    }
  }

  const clearHighlights = () => {
    const parents = new Set(highlights.map((mark) => mark.parentNode))
    for (const mark of highlights) mark.replaceWith(mark.firstChild)
    for (const parent of parents) parent.normalize()
    highlights.length = 0
  }

  const highlightText = (element, terms, wholeTerms) => {
    const alternatives = terms.sort((a, b) => b.length - a.length).map(_.escapeRegExp).join('|')
    // Use the same word separators as MiniSearch for its matched terms.
    const separator = '[\\n\\r\\p{Z}\\p{P}]'
    const pattern = new RegExp(
      wholeTerms ? `(^|${separator})(${alternatives})(?=$|${separator})` : alternatives,
      'giu'
    )
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    const textNodes = []
    while (walker.nextNode()) textNodes.push(walker.currentNode)

    for (const node of textNodes) {
      const matches = [...node.data.matchAll(pattern)]
      if (!matches.length) continue

      const fragment = document.createDocumentFragment()
      let offset = 0
      for (const match of matches) {
        const text = wholeTerms ? match[2] : match[0]
        const start = match.index + (wholeTerms ? match[1].length : 0)
        const mark = document.createElement('mark')
        mark.className = 'p-0'
        mark.textContent = text
        fragment.append(node.data.slice(offset, start), mark)
        highlights.push(mark)
        offset = start + text.length
      }
      fragment.append(node.data.slice(offset))
      node.replaceWith(fragment)
    }
  }

  const highlightMatches = (card, match, wholeTerms) => {
    for (const element of card.querySelectorAll('[data-search-field]')) {
      const field = element.dataset.searchField
      const terms = Object.keys(match).filter((term) =>
        match[term].includes(field) || (field === 'uri' && match[term].includes('uri_path'))
      )
      if (terms.length) highlightText(element, terms, wholeTerms)
    }
  }

  const showCatalogResults = () => {
    elements.forEach((element) => {
      element.classList.toggle('d-none', !matchesCatalog(element.dataset.uri))
    })
  }

  const filterByResults = (results, wholeTerms = false) => {
    const matchesByUri = new Map(results.filter(({ id }) => matchesCatalog(id)).map(({ id, match }) => [id, match]))
    setSearchStatus(matchesByUri.size ? '' : 'No results found.')

    elements.forEach((element) => {
      const match = matchesByUri.get(element.dataset.uri)
      element.classList.toggle('d-none', !match)
      if (match) highlightMatches(element, match, wholeTerms)
    })
  }

  const handleInput = () => {
    const query = filterInput.value.trim()

    if (!indexReady || !miniSearch) {
      showCatalogResults()
      return
    }

    clearHighlights()
    if (!query) {
      setSearchStatus('')
      showCatalogResults()
      return
    }

    if (/^https?:\/\//i.test(query)) {
      const stripTrailingSlashes = (value) => value.replace(/\/+$/, '')
      const uri = stripTrailingSlashes(query)
      const urlWithoutSuffix = stripTrailingSlashes(query.split(/[?#]/, 1)[0])
      const matchesUrl = (value) => {
        const url = stripTrailingSlashes(value)
        return url === uri || url === urlWithoutSuffix
      }
      const results = docs.flatMap((doc) => {
        const match = {}
        if (matchesUrl(doc.uri) || matchesUrl(doc.pageUrl)) match[doc.uri] = ['uri']
        if (matchesUrl(doc.attributeUri) || matchesUrl(doc.attributeUrl)) match[doc.attributeUri] = ['attributeUri']
        return Object.keys(match).length ? [{ id: doc.uri, match }] : []
      })
      filterByResults(results)
      return
    }

    if (/^\S*\/\S*$/.test(query)) {
      const lowerCaseQuery = query.toLowerCase()
      const results = docs.flatMap((doc) => {
        const fields = textFields.filter(
          (field) => typeof doc[field] === 'string' && doc[field].toLowerCase().includes(lowerCaseQuery)
        )
        if (doc.uri_path.toLowerCase().includes(lowerCaseQuery)) fields.push('uri_path')
        if (doc.attributeUri.toLowerCase().includes(lowerCaseQuery)) fields.push('attributeUri')
        return fields.length ? [{ id: doc.uri, match: { [query]: fields } }] : []
      })
      filterByResults(results)
      return
    }

    const results = miniSearch.search(query, {
      prefix: true,
      fuzzy: 0.2
    })
    filterByResults(results, true)
  }

  const debouncedInput = _.debounce(handleInput, 300)

  catalogFilter?.addEventListener('change', () => {
    debouncedInput.cancel()
    handleInput()
  })
  filterInput.addEventListener("input", debouncedInput)
  filterInput.form.addEventListener('submit', (event) => {
    event.preventDefault()
    debouncedInput.cancel()
    handleInput()
  })
  filterInput.form.addEventListener('reset', (event) => {
    event.preventDefault()
    debouncedInput.cancel()
    filterInput.value = ''
    handleInput()
    filterInput.focus()
  })
})
