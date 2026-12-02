
import {
  KNOWLEDGE_TAXONOMY
} from "./knowledgeTaxonomy.js";

export const UNIVERSAL_TAXONOMY = {

  people: {
    label: "People",
    categories: {
      historical_figures: "Historical figures",
      scientists: "Scientists",
      inventors: "Inventors",
      philosophers: "Philosophers",
      artists: "Artists",
      musicians: "Musicians",
      political_figures: "Political figures",
      military_figures: "Military figures",
      authors: "Authors",
      educators: "Educators",
      other: "Other public biographies"
    }
  },

  locations: {
    label: "Locations",
    categories: {
      continents: "Continents",
      countries: "Countries",
      territories: "Territories",
      states: "States and provinces",
      counties: "Counties and districts",
      cities: "Cities",
      towns: "Towns and villages",
      geographical_features: "Geographical features",
      historical_locations: "Historical locations",
      extraterrestrial: "Extraterrestrial locations"
    }
  },

  buildings: {
    label: "Buildings and structures",
    categories: {
      residential: "Residential",
      commercial: "Commercial",
      government: "Government",
      educational: "Educational",
      religious: "Religious",
      industrial: "Industrial",
      historical: "Historical",
      monuments: "Monuments",
      infrastructure: "Infrastructure",
      research: "Research facilities"
    }
  },

  subjects: {
    label: "Subjects",
    categories: KNOWLEDGE_TAXONOMY
  },

  organizations: {
    label: "Organizations",
    categories: {
      governments: "Governments",
      businesses: "Businesses",
      universities: "Universities",
      research: "Research institutions",
      nonprofit: "Nonprofit organizations",
      international: "International organizations",
      cultural: "Cultural organizations"
    }
  },

  events: {
    label: "Events",
    categories: {
      historical: "Historical events",
      political: "Political events",
      scientific: "Scientific events",
      natural: "Natural events",
      cultural: "Cultural events",
      economic: "Economic events",
      astronomical: "Astronomical events"
    }
  },

  nature: {
    label: "Nature",
    categories: {
      animals: "Animals",
      plants: "Plants",
      fungi: "Fungi",
      microorganisms: "Microorganisms",
      minerals: "Minerals",
      elements: "Chemical elements",
      ecosystems: "Ecosystems",
      celestial_objects: "Celestial objects"
    }
  },

  technology: {
    label: "Technology and inventions",
    categories: {
      computing: "Computing",
      artificial_intelligence: "Artificial intelligence",
      electronics: "Electronics",
      energy: "Energy systems",
      transportation: "Transportation",
      communications: "Communications",
      manufacturing: "Manufacturing",
      aerospace: "Aerospace",
      inventions: "Inventions"
    }
  },

  documents: {
    label: "Documents and evidence",
    categories: {
      books: "Books",
      research_papers: "Research papers",
      historical_records: "Historical records",
      government_records: "Government records",
      patents: "Patents",
      legal_documents: "Legal documents",
      technical_documents: "Technical documents"
    }
  },

  concepts: {
    label: "Concepts and theories",
    categories: {
      scientific_theories: "Scientific theories",
      mathematical_concepts: "Mathematical concepts",
      philosophical_concepts: "Philosophical concepts",
      hypotheses: "Hypotheses",
      principles: "Principles",
      models: "Models"
    }
  },

  unclassified: {
    label: "Awaiting classification",
    categories: {
      pending: "Pending classification"
    }
  }
};

export function normalizeIndexKey(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function getUniversalCategories() {
  return Object.entries(UNIVERSAL_TAXONOMY)
    .map(([id, definition]) => ({
      id,
      label: definition.label
    }));
}

export function getUniversalSubcategories(category) {
  if (
    !Object.hasOwn(
      UNIVERSAL_TAXONOMY,
      category
    )
  ) {
    return [];
  }

  return Object.entries(
    UNIVERSAL_TAXONOMY[category].categories
  ).map(([id, value]) => ({
    id: normalizeIndexKey(id),

    label: Array.isArray(value)
      ? id
      : value,

    children: Array.isArray(value)
      ? value.map(subject => ({
          id: normalizeIndexKey(subject),
          label: subject
        }))
      : []
  }));
}
