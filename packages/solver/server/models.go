package server

// Format describes the device vocabulary and study inputs of one case format.
type Format struct {
	Native               bool     `json:"native"`
	CaseEncoding         string   `json:"caseEncoding"`
	PositiveBusNumbers   bool     `json:"positiveBusNumbers"`
	SynchronousReference bool     `json:"synchronousReference"`
	Models               []Model  `json:"models"`
	States               bool     `json:"states"`
	Partitions           bool     `json:"partitions"`
	Events               []string `json:"events"`
}

// Model describes a device as it appears in an input case.
type Model struct {
	RequiresState bool        `json:"requiresState,omitempty"`
	Class         string      `json:"class"`
	Description   string      `json:"description"`
	Parameters    []Parameter `json:"parameters"`
	Buses         []Port      `json:"buses"`
	Inputs        []Port      `json:"inputs"`
	Outputs       []Port      `json:"outputs"`
	Monitors      []Field     `json:"monitors"`
	InitialValues []Field     `json:"initial_values"`
}

type Port struct {
	Name        string `json:"name"`
	Description string `json:"description"`
}

type Field struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Units       string `json:"units"`
}

type Parameter struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Units       string `json:"units"`
	Symbol      string `json:"symbol"`
	Required    bool   `json:"required,omitempty"`
	Reference   string `json:"reference,omitempty"`
	// Only is the one value the solver represents. Positive marks a value it needs above zero.
	Only     *float64 `json:"only,omitempty"`
	Positive bool     `json:"positive,omitempty"`
}
