document.addEventListener("DOMContentLoaded", () => {
  const filterInput = document.getElementById("filter")
  if (!filterInput) return

  // Collect all result cards on this page
  const elements = Array.prototype.slice.call(
    document.querySelectorAll(".element[data-uri]")
  )
  if (elements.length === 0) {
    return
  }

  // Map url -> DOM element for quick lookup
  const elementByUri = new Map()
  elements.forEach(element => {
    const url = element.getAttribute("data-uri")
    if (url) {
      elementByUri.set(url, element)
    }
  })

  let miniSearch = null
  let indexReady = false
  let docs = []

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
      const baseFields = ['uri', 'uri_path', 'comment', 'attributeUri']

      // Collect all keys starting with text_ or title_ across ALL items
      const dynamicFieldSet = new Set()

      data.forEach((item) => {
        Object.keys(item).forEach(key => {
          if (/^(text_|title_)/.test(key)) {
            dynamicFieldSet.add(key)
          }
        })
      })

      const dynamicFields = Array.from(dynamicFieldSet)

      // Merge and make sure fields are unique
      const allFields = baseFields.concat(
        dynamicFields.filter((field) => baseFields.indexOf(field) === -1)
      )

      miniSearch = new MiniSearch({
        fields: allFields,
        storeFields: ["uri"],
        idField: "uri"
      })

      docs = data
        .filter((item) => item.uri && elementByUri.has(item.uri))
        .map((item) => {
          const doc = { uri: item.uri || "" }

          allFields.forEach((field) => {
            // Fall back to empty string if missing / null
            doc[field] = item[field] || ""
          })

          doc.uri_path = item.uri_path || item.path || ''
          doc.attributeUri = item.type === 'question' ? item.attribute?.uri || '' : ''
          return doc
        })

      miniSearch.addAll(docs)
      indexReady = true
      handleInput()
    })
    .catch((err) => console.error("MiniSearch: could not load or build index.json", err))

  const showAll = () => {
    elements.forEach((element) => {
      element.classList.remove("d-none")
    })
  }

  const filterByResults = (resultUris) => {
    const visibleUrls = new Set(resultUris)

    elements.forEach((element) => {
      const url = element.getAttribute("data-uri")
      if (visibleUrls.has(url)) {
        element.classList.remove("d-none")
      } else {
        element.classList.add("d-none")
      }
    })
  }

  const handleInput = () => {
    const query = filterInput.value.trim()

    if (!indexReady || !miniSearch || !query) {
      showAll()
      return
    }

    if (/^\S*\/\S*$/.test(query)) {
      const isFullUri = /^https?:\/\//i.test(query)
      const matches = docs.filter((doc) => {
        if (isFullUri) {
          return doc.uri === query || doc.attributeUri === query
        }
        return doc.uri_path.includes(query) || doc.attributeUri.includes(query)
      })
      filterByResults(matches.map((doc) => doc.uri))
      return
    }

    const results = miniSearch.search(query, {
      prefix: true,
      fuzzy: 0.2
    })
    filterByResults(results.map((result) => result.id))
  }

  const debouncedInput = _.debounce(handleInput, 300)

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
